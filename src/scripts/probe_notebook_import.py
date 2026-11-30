"""Create paired tiny CSV/TXT samples to diagnose Notebook source import.
These are diagnostic samples, NOT the complete report.
"""
import csv
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED


def main():
    reports=Path(__file__).resolve().parents[2]/'reports'
    source=reports/'Bao_cao_so_lieu_quy_can_2026-11-27_can_nghi_trung_csv_notebook'
    output=reports/'Notebook_thu_50_dong'
    output.mkdir(exist_ok=True)
    files=[]
    for prefix,part in [('02_Chi_tiet_quy_can','01'),('08_Bang_tinh_gia_Drive','02'),('09_Tep_noi_bo','01')]:
        original=source/f'{prefix}_part_{part}.csv'
        with original.open(encoding='utf-8-sig',newline='') as handle:
            reader=csv.reader(handle);header=next(reader)
            data=[]
            for row in reader:
                data.append(row)
                if len(data)==50:break
        sample=output/f'THU_{prefix}_50_DONG.csv'
        with sample.open('w',encoding='utf-8-sig',newline='') as handle:
            csv.writer(handle,lineterminator='\r\n').writerows([header]+data)
        textfile=sample.with_suffix('.txt')
        textfile.write_text(
            'MAU THU NHAP NGUON - CHI 50 DONG, KHONG PHAI TOAN BO DU LIEU\n'
            f'File goc: {original.name}\n'
            'Cot (JSON): '+json.dumps(header,ensure_ascii=False)+'\n'
            'Moi dong ben duoi la mang JSON theo dung thu tu cot.\n'+
            '\n'.join(json.dumps(row,ensure_ascii=False) for row in data)+'\n',encoding='utf-8-sig')
        with sample.open(encoding='utf-8-sig',newline='') as handle:
            assert list(csv.reader(handle))==[header]+data
        lines=textfile.read_text(encoding='utf-8-sig').splitlines()
        assert [json.loads(line) for line in lines[4:]]==data
        files.extend([sample,textfile])
        print(f'{prefix}: 50 rows; CSV {sample.stat().st_size} bytes; TXT {textfile.stat().st_size} bytes')
    guide=output/'HUONG_DAN.txt'
    guide.write_text(
        'Chi la mau thu 50 dong, khong phai ban du lieu day du.\n'
        'Tao notebook tam moi de tranh nguon trung/gioi han notebook cu.\n'
        'Tai rieng THU_02_Chi_tiet_quy_can_50_DONG.csv, cho xu ly xong.\n'
        'Sau do tai file .txt cung ten. Bao lai tung file thanh cong hay loi.\n'
        'Lap lai voi 08 va 09 neu can. Khong tai ZIP hay file HUONG_DAN lam nguon.\n'
        'CSV va TXT co cung 50 dong va du 100% cot/gia tri cua mau.\n',encoding='utf-8-sig')
    with ZipFile(output.with_suffix('.zip'),'w',ZIP_DEFLATED) as zipped:
        for file in files+[guide]:zipped.write(file,file.name)
    print(output.with_suffix('.zip'))


if __name__=='__main__':main()
