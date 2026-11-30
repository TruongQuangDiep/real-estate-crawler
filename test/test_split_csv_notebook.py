import csv
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src' / 'scripts'))
from split_csv_notebook import split_folder


class SplitTests(unittest.TestCase):
    def test_values_headers_and_groups_survive(self):
        with tempfile.TemporaryDirectory() as temp:
            source=Path(temp)/'csv';source.mkdir()
            detail=[['Code','Note']]+[[str(i).zfill(3),'Tiếng Việt, "quote"\nxuống dòng'] for i in range(5)]
            candidates=[['intro','']]*7+[['Group','Code']]+[[g,str(i)] for g in ['NT1','NT2','NT3'] for i in range(2)]
            for name,data in [('02_Chi_tiet.csv',detail),('07_Can_nghi_trung.csv',candidates),('03_Projects.csv',[['A'],['B']])]:
                with (source/name).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(data)
            result=split_folder(source,max_rows=3)
            output=source.with_name('csv_notebook')
            for item in result['files']:
                if not item['split']:
                    self.assertEqual((source/item['original']).read_bytes(),(output/item['parts'][0]).read_bytes())
                    continue
                original=detail if item['original'].startswith('02_') else candidates
                header=item['header_rows'];rebuilt=original[:header];groups={}
                for part in item['parts']:
                    with (output/part).open(encoding='utf-8-sig',newline='') as f:rows=list(csv.reader(f))
                    self.assertEqual(rows[:header],original[:header])
                    self.assertLessEqual(len(rows)-header,3)
                    rebuilt.extend(rows[header:])
                    if header==8:
                        for row in rows[header:]:groups.setdefault(row[0],set()).add(part)
                self.assertEqual(rebuilt,original)
                self.assertTrue(all(len(parts)==1 for parts in groups.values()))


if __name__=='__main__':unittest.main()
