"""Read only the three worksheets needed for reviewed dedup, including strike markers."""
from datetime import datetime, date
import json
import sys
from openpyxl import load_workbook


def value(v):
    if isinstance(v, (datetime,date)):
        return {'excel_date':v.isoformat()}
    return v


def main():
    wb=load_workbook(sys.argv[1],read_only=True,data_only=True)
    result={}
    try:
        for name in ['Chi_tiet_quy_can','Tong_hop_so_lieu','Danh_sach_tat_ca_du_an']:
            if name not in wb.sheetnames:continue
            ws=wb[name];content=[]
            for n,row in enumerate(ws.iter_rows(),1):
                vals=[value(c.value) for c in row]
                if not any(v is not None for v in vals):continue
                strike=[i for i,c in enumerate(row,1) if c.font is not None and c.font.strike]
                content.append({'number':n,'values':vals,'strike':strike})
            # Google-exported sheets can omit <dimension>; read-only max_column
            # then stays None even though iter_rows yields all populated cells.
            result[name]={'columns':max((len(r['values']) for r in content),default=0),'rows':content}
        with open(sys.argv[2],'w',encoding='utf-8') as handle:json.dump(result,handle,ensure_ascii=False)
    finally:wb.close()


if __name__=='__main__':main()
