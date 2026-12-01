"""Independent, read-only verification of a reviewed dedup export against its source."""
from datetime import datetime
import hashlib
import json
import math
from pathlib import Path
import sys
from openpyxl import load_workbook


def same(a,b):
    a='' if a is None else a;b='' if b is None else b
    if isinstance(a,(float,int)) and isinstance(b,(float,int)):
        return math.isclose(a,b,rel_tol=1e-14,abs_tol=1e-6)
    return a==b


source=Path(sys.argv[1]);output=Path(sys.argv[2])
evidence=json.loads(output.with_name(output.stem+'_kiem_tra.json').read_text(encoding='utf-8'))
assert hashlib.sha256(source.read_bytes()).hexdigest()==evidence['sourceHash']
wb=load_workbook(source,read_only=True,data_only=True);ws=wb['Chi_tiet_quy_can'];expected={};yes=set();rejected=set()
for row_number,row in enumerate(ws.iter_rows(),1):
    vals=[c.value for c in row]
    if row_number==1:
        headers=vals;decision=headers.index('Giữ lại(yes)/bỏ(no)');code=headers.index('Mã căn');continue
    if not vals[code]:continue
    identity=int(vals[0]);assert identity not in expected
    expected[identity]=(row_number,vals)
    manual=str(vals[decision] or '').lower()
    strike=any(row[c].font.strike for c in [1,2,code])
    if manual=='yes':yes.add(row_number)
    if manual=='no' or (strike and manual!='yes'):rejected.add(row_number)
wb.close();print(f'Source read: {len(expected)} records',flush=True)
wb=load_workbook(output,read_only=True,data_only=True)
master_count=0;representatives=set();group_ids=set();master_rows={}
for n,row in enumerate(wb['Quy_can_da_loc'].iter_rows(values_only=True),1):
    if n==1:
        master_headers=list(row);rep_col=master_headers.index('Dòng gốc được chọn');group_col=master_headers.index('Nhóm sau lọc');continue
    master_count+=1;rep=int(row[rep_col]);assert rep not in representatives;representatives.add(rep)
    assert row[group_col] not in group_ids;group_ids.add(row[group_col]);master_rows[rep]=row
assert yes<=representatives
assert not(rejected & representatives)
seen=set();status_counts={};audit_count=0
for n,row in enumerate(wb['Nguon_doi_chieu'].iter_rows(values_only=True),1):
    if n==1:
        audit_headers=list(row);status_col=audit_headers.index('Xử lý dòng');continue
    identity=int(row[0]);assert identity not in seen;seen.add(identity);audit_count+=1
    original_row,vals=expected[identity]
    for c,(a,b) in enumerate(zip(vals,row[:len(headers)]),1):
        assert same(a,b),(original_row,c,a,b)
    status=row[status_col];status_counts[status]=status_counts.get(status,0)+1
assert seen==set(expected)
assert master_count==evidence['kept'] and audit_count==evidence['input']
assert audit_count==master_count+evidence['manualRemoved']+evidence['automaticRemoved']
wb.close()
print(json.dumps({'verified_source_values':audit_count*len(headers),'input':audit_count,'representatives':master_count,
                  'manual_yes_retained':len(yes),'rejected_not_representatives':len(rejected),'statuses':status_counts},ensure_ascii=True))
