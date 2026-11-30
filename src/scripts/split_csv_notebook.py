"""Split report CSVs into smaller Notebook sources without dropping records.

Run: python src/scripts/split_csv_notebook.py [csv_folder]
Limits here are conservative local estimates, not Google's tokenizer.
"""
import argparse
import csv
import hashlib
import itertools
import json
from pathlib import Path
import shutil
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

SPLIT_PREFIXES = ('02_', '07_', '08_', '09_')


def rows(path):
    with path.open(encoding='utf-8-sig', newline='') as handle:
        yield from csv.reader(handle)


def metrics(records):
    return (sum(len(c.split()) for r in records for c in r),
            sum(len(c) for r in records for c in r), len(records))


def fingerprint(records):
    digest = hashlib.sha256()
    count = 0
    for record in records:
        digest.update(json.dumps(record, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
        digest.update(b'\n')
        count += 1
    return count, digest.hexdigest()


def split_folder(source, output=None, max_words=100000, max_chars=1000000, max_rows=4000):
    source = Path(source).resolve(strict=True)
    output = Path(output).resolve() if output else source.with_name(source.name + '_notebook')
    archive = output.with_suffix('.zip')
    if output.exists() or archive.exists():
        raise FileExistsError(f'Output already exists: {output}; use --output for another folder.')
    files = sorted(source.glob('*.csv'))
    if not files:
        raise ValueError('No CSV files found')
    if min(max_words, max_chars, max_rows) <= 0:
        raise ValueError('Limits must be positive')
    output.parent.mkdir(parents=True, exist_ok=True)
    manifest = {'source': str(source), 'limits': {'estimated_words': max_words,
                'characters': max_chars, 'data_rows': max_rows}, 'files': []}
    with tempfile.TemporaryDirectory(prefix='.notebook_split_', dir=output.parent) as temp:
        stage = Path(temp)
        for file in files:
            if not file.name.startswith(SPLIT_PREFIXES):
                shutil.copy2(file, stage / file.name)
                manifest['files'].append({'original': file.name, 'parts': [file.name], 'split': False})
                continue
            original = list(rows(file))
            # Candidate sheet contains seven intro rows and the header in row 8.
            header_count = 8 if file.name.startswith('07_') else 1
            prefix, data = original[:header_count], original[header_count:]
            base = metrics(prefix)
            batches, current, totals = [], [], base
            # Preserve contiguous candidate groups within one part.
            groups = [list(g) for _, g in itertools.groupby(data, key=lambda r: r[0])] if header_count == 8 else [[r] for r in data]
            for group in groups:
                size = metrics(group)
                if base[0]+size[0] > max_words or base[1]+size[1] > max_chars or size[2] > max_rows:
                    raise ValueError(f'{file.name}: one row/group exceeds limits; cannot split without breaking it')
                if current and (totals[0]+size[0] > max_words or totals[1]+size[1] > max_chars or totals[2]-base[2]+size[2] > max_rows):
                    batches.append(current)
                    current, totals = [], base
                current.extend(group)
                totals = tuple(a+b for a,b in zip(totals,size))
            if current or not batches:
                batches.append(current)
            parts, summaries = [], []
            for index, batch in enumerate(batches, 1):
                name = f'{file.stem}_part_{index:02d}.csv'
                with (stage / name).open('w', encoding='utf-8-sig', newline='') as handle:
                    csv.writer(handle, lineterminator='\r\n').writerows(prefix+batch)
                word_count, chars, _ = metrics(prefix+batch)
                summaries.append({'file': name, 'data_rows': len(batch), 'estimated_words': word_count,
                                  'characters': chars, 'bytes': (stage/name).stat().st_size})
                parts.append(name)
            rebuilt = itertools.chain(prefix, *(itertools.islice(rows(stage/name), header_count, None) for name in parts))
            if fingerprint(original) != fingerprint(rebuilt):
                raise ValueError(f'Row/value/order mismatch after splitting: {file.name}')
            manifest['files'].append({'original': file.name, 'split': True, 'header_rows': header_count,
                                      'original_rows': len(original), 'parts': parts, 'part_metrics': summaries,
                                      'verified_sha256_rows': fingerprint(original)[1]})
            print(f'{file.name}: {len(data)} data rows -> {len(parts)} parts; all values/order verified', flush=True)
        manifest['csv_count'] = sum(len(item['parts']) for item in manifest['files'])
        manifest['replacement_csv_count'] = sum(len(item['parts']) for item in manifest['files'] if item['split'])
        (stage/'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
        (stage/'README.txt').write_text(
            'Giai nen ZIP truoc khi tai len Notebook. Khong tai ZIP/manifest/README lam nguon.\n'
            'Giu 5 nguon da tai thanh cong. Xoa 4 nguon bi do, thay bang cac file *_part_*.csv.\n'
            'Thu tai 1 phan cua moi nhom truoc. Day la ban chia nho, khong dam bao Google se nhan.\n'
            'Tieu de lap lai moi phan; nhom nghi trung khong bi tach giua cac phan.\n'
            '5 CSV khong chia duoc kem lai chi de luu tru day du, khong can tai lai neu da co.\n', encoding='utf-8-sig')
        stage.rename(output)
    with ZipFile(archive, 'w', ZIP_DEFLATED) as zipped:
        for item in sorted(output.iterdir()):
            zipped.write(item, item.name)
    print(f"Complete: {manifest['csv_count']} CSVs; {manifest['replacement_csv_count']} replacement parts")
    print(archive)
    return manifest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', nargs='?', type=Path, default=Path(__file__).resolve().parents[2]/'reports'/'Bao_cao_so_lieu_quy_can_2026-11-27_can_nghi_trung_csv')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--max-words', type=int, default=100000)
    parser.add_argument('--max-chars', type=int, default=1000000)
    parser.add_argument('--max-rows', type=int, default=4000)
    args = parser.parse_args()
    split_folder(args.input, args.output, args.max_words, args.max_chars, args.max_rows)
