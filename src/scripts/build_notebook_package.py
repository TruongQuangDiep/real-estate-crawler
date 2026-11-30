"""Build one complete Notebook package: small CSVs, candidate CSV parts, large tables as TXT.
Every input row/value is verified after conversion. No network upload is performed.
"""
import argparse
import csv
import itertools
import json
from pathlib import Path
import shutil
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED
from split_csv_notebook import rows, fingerprint, split_folder

TEXT_PREFIXES=('02_','08_','09_')


def build(source,output,max_chars=450000,max_words=70000,max_rows=2000):
    source=Path(source).resolve(strict=True);output=Path(output).resolve()
    archive=output.with_suffix('.zip')
    if output.exists() or archive.exists():raise FileExistsError(f'Output exists: {output}')
    previous=source.with_name(source.name+'_notebook')
    if not (previous/'manifest.json').exists():split_folder(source)
    previous_manifest=json.loads((previous/'manifest.json').read_text(encoding='utf-8'))
    entries={item['original']:item for item in previous_manifest['files']}
    manifest={'source_folder':str(source),'source_files':[],'limits':{'txt_chars':max_chars,'txt_estimated_words':max_words,'txt_rows':max_rows}}
    output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.notebook_full_',dir=output.parent) as temp:
        stage=Path(temp);upload=stage/'NGUON_TAI_LEN';upload.mkdir()
        for original in sorted(source.glob('*.csv')):
            original_count,original_hash=fingerprint(rows(original))
            record={'original':original.name,'original_rows':original_count,'row_sha256':original_hash,'parts':[]}
            if original.name.startswith('07_'):
                item=entries[original.name];header_count=item['header_rows']
                prefix=list(itertools.islice(rows(original),header_count))
                for name in item['parts']:
                    shutil.copy2(previous/name,upload/name);record['parts'].append(name)
                rebuilt=itertools.chain(prefix,*(itertools.islice(rows(upload/name),header_count,None) for name in record['parts']))
                assert fingerprint(rebuilt)==(original_count,original_hash),'Candidate rows changed'
            elif not original.name.startswith(TEXT_PREFIXES):
                shutil.copy2(original,upload/original.name);record['parts']=[original.name]
                assert original.read_bytes()==(upload/original.name).read_bytes()
            else:
                records=iter(rows(original));header=next(records)
                preamble=('BẢNG DỮ LIỆU GỐC: '+original.name+'\n'
                          'Đây là một phần dữ liệu đầy đủ, không phải bản tóm tắt hoặc mẫu thử.\n'
                          'Mỗi dòng trong DATA_JSON_ROWS là một bản ghi dạng mảng JSON.\n'
                          'Đọc giá trị theo đúng thứ tự các cột bên dưới; chuỗi rỗng là ô trống.\n'
                          'COLUMNS_JSON\n'+json.dumps(header,ensure_ascii=False)+'\nDATA_JSON_ROWS\n')
                batch=[];chars=len(preamble);words=len(preamble.split())
                metrics=[]
                def flush():
                    name=f'{original.stem}_part_{len(record["parts"])+1:02d}.txt'
                    contents=preamble+''.join(batch)
                    (upload/name).write_text(contents,encoding='utf-8-sig')
                    assert len(contents)<=max_chars and len(contents.split())<=max_words
                    record['parts'].append(name)
                    metrics.append({'file':name,'rows':len(batch),'chars':len(contents),'estimated_words':len(contents.split()),'bytes':(upload/name).stat().st_size})
                for row in records:
                    line=json.dumps(row,ensure_ascii=False)+'\n';line_words=len(line.split())
                    if len(preamble)+len(line)>max_chars or len(preamble.split())+line_words>max_words:
                        raise ValueError(f'One row is too large: {original.name}')
                    if batch and (chars+len(line)>max_chars or words+line_words>max_words or len(batch)>=max_rows):
                        flush();batch=[];chars=len(preamble);words=len(preamble.split())
                    batch.append(line);chars+=len(line);words+=line_words
                if batch:flush()
                def restored():
                    yield header
                    for name in record['parts']:
                        text=(upload/name).read_text(encoding='utf-8-sig')
                        assert text.startswith(preamble)
                        for line in text[len(preamble):].splitlines():yield json.loads(line)
                assert fingerprint(restored())==(original_count,original_hash),'TXT values/order changed'
                record['part_metrics']=metrics
            manifest['source_files'].append(record)
            print(f'{original.name} -> {len(record["parts"])} files; verified {original_count} rows',flush=True)
        manifest['upload_file_count']=sum(len(item['parts']) for item in manifest['source_files'])
        if manifest['upload_file_count']>100:raise ValueError('Package exceeds 100 sources; choose larger chunk limits or separate notebooks')
        (stage/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
        (stage/'DOC_TRUOC_KHI_TAI_LEN.txt').write_text(
            'BỘ DỮ LIỆU ĐẦY ĐỦ CHO NOTEBOOK\n'
            f'Tổng cộng {manifest["upload_file_count"]} nguồn dữ liệu, từ đủ 9 sheet gốc.\n'
            '1. Giải nén ZIP.\n'
            '2. Tạo một notebook mới để không lẫn nguồn cũ/lặp/lỗi.\n'
            '3. Chỉ tải các file bên trong thư mục NGUON_TAI_LEN, từng đợt 5-10 file.\n'
            '4. Không tải ZIP, manifest.json hoặc file hướng dẫn này làm nguồn.\n'
            'Các bảng 02/08/09 chuyển thành TXT có đủ cột và giá trị, không phải tóm tắt.\n'
            '5 CSV nhỏ giữ nguyên; nhóm 07 giữ các phần CSV đã chia.\n'
            'Giá trị và thứ tự từng dòng đã được đối chiếu đầy đủ bằng hash.\n'
            'Chưa thể xác nhận Google tiếp nhận khi chưa thử tải thực tế.\n'
            'Cần notebook đủ số nguồn; gói Plus hiện hỗ trợ 100 nguồn.\n',encoding='utf-8-sig')
        stage.rename(output)
    with ZipFile(archive,'w',ZIP_DEFLATED) as zipped:
        for file in sorted(output.rglob('*')):
            if file.is_file():zipped.write(file,file.relative_to(output))
    print(f'COMPLETE: {manifest["upload_file_count"]} sources; {archive}')
    return manifest


if __name__=='__main__':
    root=Path(__file__).resolve().parents[2]/'reports'
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input',nargs='?',type=Path,default=root/'Bao_cao_so_lieu_quy_can_2026-11-27_can_nghi_trung_csv')
    parser.add_argument('--output',type=Path,default=root/'Bao_cao_2026-11-27_Notebook_day_du')
    args=parser.parse_args();build(args.input,args.output)
