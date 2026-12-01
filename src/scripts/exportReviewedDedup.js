const ExcelJS=require('exceljs');
const fs=require('fs');const path=require('path');const crypto=require('crypto');
const {deduplicate,present,positive,norm}=require('../services/reviewedDedup');
const {segment}=require('../services/unitFields');
const {projectKey}=require('../services/duplicateCandidates');
const source=path.resolve(process.argv[2]||'C:/Users/User/Downloads/Bao_cao_so_lieu_quy_can_2026-11-27.xlsx');
const destination=path.resolve(process.argv[3]||'reports/Bao_cao_loc_trung_theo_mau_sep_2026-12-01.xlsx');
function readReviewed(file){
  const temp=fs.mkdtempSync(path.join(require('os').tmpdir(),'crawler-reviewed-'));
  const jsonPath=path.join(temp,'input.json');
  try {
    require('child_process').execFileSync('python',[path.join(__dirname,'read_reviewed_workbook.py'),file,jsonPath],{stdio:'inherit'});
    const data=JSON.parse(fs.readFileSync(jsonPath,'utf8'),(_k,v)=>v?.excel_date?new Date(v.excel_date+'Z'):v);
    return {getWorksheet(name){
      const sheet=data[name];if(!sheet)return null;
      const wrap=row=>({getCell(c){return {value:row.values[c-1],font:{strike:row.strike.includes(c)}};}});
      return {columnCount:sheet.columns,getCell(r,c){const row=sheet.rows.find(row=>row.number===r);return row?wrap(row).getCell(c):{value:null};},
        eachRow(fn){for(const row of sheet.rows)fn(wrap(row),row.number);}};
    }};
  } finally {if(fs.existsSync(jsonPath))fs.unlinkSync(jsonPath);fs.rmdirSync(temp);}
}
function val(cell){const v=cell.value;if(v?.hyperlink)return v.hyperlink;if(v?.richText)return v.richText.map(t=>t.text).join('');return v?.formula?v.result??'':v;}
function table(wb,name,headers,widths=[]){
  const ws=wb.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]});
  ws.columns=headers.map((header,i)=>({header,key:`c${i}`,width:widths[i]||24}));
  ws.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'},size:10};
  ws.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1E3A8A'}};
  ws.getRow(1).height=48;ws.getRow(1).alignment={wrapText:true,vertical:'middle',horizontal:'center'};
  return ws;
}
function add(ws,values,height=32){const row=ws.addRow(values);row.height=height;row.alignment={wrapText:true,vertical:'middle'};return row;}
function finalize(ws){ws.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,ws.rowCount),column:ws.columnCount}};}
async function main(){
  if(fs.existsSync(destination))throw new Error('Output already exists; choose a different destination.');
  const sourceHash=crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
  console.log('Reading reviewed workbook (values and strike markers)...');
  let original=readReviewed(source);
  const sheet=original.getWorksheet('Chi_tiet_quy_can');if(!sheet)throw new Error('Missing detail sheet');
  const headers=Array.from({length:sheet.columnCount},(_,i)=>String(val(sheet.getCell(1,i+1))||''));
  const index=name=>{const n=headers.indexOf(name);if(n<0)throw new Error(`Missing column ${name}`);return n;};
  const ix={stt:index('STT'),source:index('Nguồn'),project:index('Dự án'),building:index('Tòa'),floor:index('Tầng'),axis:index('Trục'),
    decision:index('Giữ lại(yes)/bỏ(no)'),code:index('Mã căn'),type:index('Loại căn'),land:index('DT đất / Thông thủy (m²)'),build:index('DT XD / Tim tường (m²)')};
  const money=headers.map((h,i)=>/^(Giá |Đơn giá)/.test(h)?i:-1).filter(i=>i>=0);
  const linkColumns=headers.map((h,i)=>/link|drive|thư mục/i.test(h)&&!/trạng|lỗi/i.test(h)?i:-1).filter(i=>i>=0);
  const observations=headers.indexOf('Theo lần quét');
  // Use the boss's renamed summary labels only where rank AND original count agree.
  const nameMap=new Map(),nameChanges=[];
  const summary=original.getWorksheet('Tong_hop_so_lieu'),catalog=original.getWorksheet('Danh_sach_tat_ca_du_an');
  if(summary&&catalog)for(const [src,cols]of[['HISALE',[2,3,4]],['VHUB',[6,7,8]],['SALEPRO',[10,11,12]]]){
    const previous=[];catalog.eachRow((r,n)=>{if(n>1&&String(val(r.getCell(2))).toUpperCase()===src)previous.push({name:val(r.getCell(3)),count:val(r.getCell(4))});});
    summary.eachRow(r=>{
      const rank=Number(val(r.getCell(cols[0]))),name=val(r.getCell(cols[1])),count=val(r.getCell(cols[2]));
      const old=previous[rank-1];if(!Number.isInteger(rank)||!old||typeof name!=='string'||Number(count)!==Number(old.count))return;
      const key=`${src}|${old.name}`;
      if(nameMap.has(key)&&nameMap.get(key)!==name)throw new Error('Conflicting project-name mapping');
      nameMap.set(key,name);if(old.name!==name)nameChanges.push([src,old.name,name,rank,count]);
    });
  }
  const records=[];
  sheet.eachRow((row,n)=>{
    if(n===1)return;
    const values=headers.map((_,i)=>val(row.getCell(i+1))??'');if(!values[ix.code]||!values[ix.source])return;
    const canonical=nameMap.get(`${String(values[ix.source]).toUpperCase()}|${values[ix.project]}`)||values[ix.project];
    const manual=String(values[ix.decision]).trim().toLowerCase();
    const strike=[ix.source,ix.project,ix.code].some(i=>row.getCell(i+1).font?.strike===true);
    const quality=values.reduce((n,v,i)=>n+(present(v)?money.includes(i)?3:1:0),0);
    records.push({row:n,values,project:canonical,code:String(values[ix.code]),manual,strike,score:quality,
      observed:observations>=0&&/đã thấy|có trong csdl/i.test(String(values[observations])),
      building:values[ix.building],floor:values[ix.floor],axis:values[ix.axis],land:values[ix.land],build:values[ix.build],
      segment:segment({unit_type:values[ix.type]})});
  });
  original=null;if(global.gc)global.gc();
  console.log(`Read ${records.length} source records; applying review and duplicate rules...`);
  const groups=deduplicate(records),kept=groups.filter(g=>g.representative);
  const wb=new ExcelJS.Workbook();wb.creator='Real Estate Crawler';wb.created=new Date();
  const overview=wb.addWorksheet('Tong_hop');overview.columns=[{width:45},{width:28},{width:28},{width:28},{width:28}];
  const extra=['Nhóm sau lọc','Nguồn có bản ghi','Số dòng nguồn','Dòng gốc được chọn','Cách chọn','Cần xác minh','Thông tin bổ sung','Khác biệt cần đối chiếu','Tất cả link nguồn/Drive'];
  const widths=headers.map((h,i)=>i===ix.project?38:i===ix.code?22:/link|drive|thư mục|lỗi|ghi chú/i.test(h)?42:22);
  const master=table(wb,'Quy_can_da_loc',[...headers,...extra],[...widths,16,28,16,22,46,18,70,80,65]);
  const audit=table(wb,'Nguon_doi_chieu',[...headers,'Nhóm sau lọc','Xử lý dòng','Dòng gốc đại diện','Lý do/đối chiếu','Dự án chuẩn dùng để ghép','Gạch ngang trong mẫu'],[...widths,16,36,22,80,38,22]);
  const review=table(wb,'Can_xac_minh',['Nhóm','Nhóm đối chiếu','Dự án','Mã căn','Dòng gốc','Nguồn','Dòng đại diện','Lý do','Giá niêm yết','Giá TTS','Giá vay','Giá TTTĐ','Đơn giá'],[16,16,38,22,14,14,18,85,24,24,24,24,24]);
  const supplements=table(wb,'Bo_sung_thong_tin',['Nhóm','Dự án','Mã căn','Trường bổ sung','Giá trị được bổ sung','Nguồn cung cấp','Dòng nguồn'],[16,38,22,35,60,25,25]);
  const rules=table(wb,'Quy_tac',['Nội dung','Giải thích'],[38,115]);
  const conflictFields=headers.map((h,i)=>i!==ix.stt&&i!==ix.source&&i!==ix.project&&i!==ix.decision&&!/ngày|lần cuối|theo lần|link|drive|thư mục|lỗi|ghi chú/i.test(h)?i:-1).filter(i=>i>=0);
  const fillColumns=headers.map((h,i)=>!['STT','Nguồn','Dự án','Mã căn','Giữ lại(yes)/bỏ(no)','Theo lần quét'].includes(h)&&!/ngày|lần cuối|link|drive|thư mục|lỗi|ghi chú/i.test(h)?i:-1).filter(i=>i>=0);
  let automaticRemoved=0,manualRemoved=0,filled=0,reviewGroups=0,priceDifferenceGroups=0;
  const statuses=new Map();
  for(const g of groups){
    const r=g.representative,conflicts=[];
    const allowed=g.members.filter(m=>!m.rejected);
    for(const i of conflictFields){
      const vals=[...new Set(g.members.map(m=>m.values[i]).filter(present).map(v=>typeof v==='number'?String(v):norm(v)))];
      if(vals.length>1)conflicts.push(headers[i]);
    }
    const priceDiff=money.some(i=>new Set(g.members.map(m=>m.values[i]).filter(positive)).size>1);
    if(priceDiff)priceDifferenceGroups++;
    const warnings=[...g.reasons,...(conflicts.length?[`Khác giữa nguồn: ${conflicts.join(', ')}`]:[])];
    const needsReview=g.review||conflicts.length>0;if(needsReview)reviewGroups++;
    const merged=r?[...r.values]:null,filledNames=[];
    if(r){
      for(const i of fillColumns)if(!present(merged[i])){
        const candidates=allowed.filter(m=>present(m.values[i]));
        const variants=new Map(candidates.map(m=>[typeof m.values[i]==='number'?String(m.values[i]):norm(m.values[i]),m]));
        if(variants.size===1){
          const provider=[...variants.values()][0];merged[i]=provider.values[i];filledNames.push(headers[i]);filled++;
          add(supplements,[g.id,r.project,r.code,headers[i],merged[i],provider.values[ix.source],candidates.map(m=>m.row).join(', ')],42);
        }
      }
      merged[ix.stt]=master.rowCount;merged[ix.project]=r.project;merged[ix.decision]='Yes';
      const sources=[...new Set(g.members.map(m=>m.values[ix.source]))].join(', ');
      const urls=[...new Set(g.members.flatMap(m=>linkColumns.map(i=>m.values[i])).filter(v=>typeof v==='string'&&/^https?:\/\//.test(v)))].join('\n');
      const how=r.manual==='yes'?'Ưu tiên Yes trong mẫu':g.members.length>1?'Chọn dòng còn được giữ, ưu tiên đã thấy và nhiều dữ liệu':'Giữ bản ghi riêng';
      const row=add(master,[...merged,g.id,sources,g.members.length,r.row,how,needsReview?'Yes':'No',filledNames.join('; '),warnings.join('; '),urls],42);
      if(r.manual==='yes')for(let c=1;c<=3;c++)row.getCell(c).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFDCFCE7'}};
    }
    for(const member of g.members){
      let status;
      if(member.rejected){status=member.manual==='no'?'Bỏ theo No trong mẫu':'Bỏ theo gạch ngang trong mẫu';manualRemoved++;}
      else if(member===r)status='Giữ đại diện';
      else {status='Gộp trùng theo tiêu chí';automaticRemoved++;}
      statuses.set(member.row,{group:g.id,status,representative:r?.row||null});
      const auditRow=add(audit,[...member.values,g.id,status,r?.row??'',warnings.join('; '),member.project,member.strike?'Yes':'No']);
      if(member.rejected){auditRow.font={strike:true,color:{argb:'FF9F1239'}};}
      if(needsReview)add(review,[g.id,g.bucketId,member.project,member.code,member.row,member.values[ix.source],r?.row??'',warnings.join('; '),...money.map(i=>member.values[i])],48);
    }
  }
  if(kept.length+automaticRemoved+manualRemoved!==records.length)throw new Error('Reconciliation failed');
  if(statuses.size!==records.length)throw new Error('Not every source row was accounted for');
  for(const r of records)if(r.manual==='yes'&&statuses.get(r.row).representative!==r.row)throw new Error('A manually retained row was replaced');
  for(const sheet of [master,audit])headers.forEach((h,i)=>{
    if(money.includes(i))sheet.getColumn(i+1).numFmt='#,##0';
    else if(/\(m²\)|Mặt tiền/.test(h))sheet.getColumn(i+1).numFmt='#,##0.00';
    else if(/Ngày ghi nhận|Lần cuối/.test(h))sheet.getColumn(i+1).numFmt='dd/mm/yyyy hh:mm:ss';
  });
  for(let c=9;c<=13;c++)review.getColumn(c).numFmt='#,##0';
  for(const sheet of [master,audit,review,supplements,rules])finalize(sheet);
  const counts={input:records.length,kept:kept.length,manualRemoved,automaticRemoved,filled,reviewGroups,priceDifferenceGroups,
    manualYes:records.filter(r=>r.manual==='yes').length,manualNo:records.filter(r=>r.manual==='no').length,strikeOnly:records.filter(r=>r.strike&&r.manual!=='no').length};
  add(overview,['KẾT QUẢ LỌC TRÙNG THEO MẪU SẾP']);overview.getRow(1).font={bold:true,size:14,color:{argb:'FF1E3A8A'}};
  for(const [label,value]of[['Bản ghi nguồn',counts.input],['Dòng đại diện sau lọc',counts.kept],['Bỏ theo No/gạch trong mẫu',manualRemoved],['Gộp theo tiêu chí đối chiếu',automaticRemoved],['Trường thiếu được bổ sung',filled],['Nhóm cần kiểm tra khác biệt',reviewGroups],['Nhóm có giá khác giữa nguồn',priceDifferenceGroups]])add(overview,[label,value]);
  add(overview,['Đối chiếu',`${records.length} = ${kept.length} + ${manualRemoved} + ${automaticRemoved}`]);
  add(overview,['Phạm vi','Dữ liệu trong file mẫu 27/11/2026; không cào mới. Dòng sau lọc không phải số căn thực tế đã xác minh.'],48);
  add(overview,['Nguồn và giá','Bảng chính dùng dòng đại diện; bổ sung khi các nguồn còn được giữ có đúng một giá trị thống nhất. Mọi giá/link gốc nằm trong Nguon_doi_chieu. Không tự lấy giá của dòng bị No/gạch.'],72);
  add(overview,['Cần kiểm tra','Can_xac_minh gồm dữ liệu khác nhau hoặc chưa đủ căn cứ gộp. Giá khác nhau giữa sàn không có nghĩa là khác căn.'],54);
  for(const n of [10,11,12])overview.mergeCells(`B${n}:E${n}`);
  add(overview,[]);
  add(overview,['Dự án','Dòng nguồn','Dòng sau lọc','No/gạch','Gộp theo tiêu chí']);
  const projectStats=new Map();
  for(const r of records){const key=projectKey(r.project);if(!projectStats.has(key))projectStats.set(key,{name:r.project,input:0,kept:0,manual:0,auto:0});const p=projectStats.get(key);p.input++;const s=statuses.get(r.row);if(s.status==='Giữ đại diện')p.kept++;else if(r.rejected)p.manual++;else p.auto++;}
  for(const p of [...projectStats.values()].sort((a,b)=>a.name.localeCompare(b.name)))add(overview,[p.name,p.input,p.kept,p.manual,p.auto],38);
  for(const [label,text]of[
    ['Nguồn dữ liệu',path.basename(source)],['Thời điểm xử lý',new Date().toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})],
    ['Ưu tiên theo mẫu','Giữ mọi dòng Yes. Loại No và dòng gạch khỏi bảng chính, giữ nguyên trong Nguon_doi_chieu. Nhóm không còn đại diện được đưa vào Can_xac_minh.'],
    ['Đối chiếu tự động','Cùng tên dự án chuẩn hóa theo từ và mã căn giữ dấu phân cách; có ít nhất một diện tích chung gần khớp; không mâu thuẫn diện tích còn lại, tòa, tầng, trục hoặc cao/thấp tầng. Mọi cặp trong nhóm phải đạt, không ghép bắc cầu.'],
    ['Ngưỡng diện tích','Lệch tối đa ngưỡng lớn hơn giữa 0,1 m² và 0,2%. Cần xác minh sai khác cách đo. Không coi mã căn riêng lẻ là duy nhất trên toàn hệ thống.'],
    ['Chọn đại diện','Yes theo mẫu; sau đó ưu tiên bản ghi không bị thiếu quan sát, nhiều trường dữ liệu hơn; hòa thì chọn dòng gốc trước. Bảng chính luôn ghi nguồn đại diện.'],
    ['Thông tin bổ sung','Chỉ điền ô thiếu khi các dòng còn được giữ trong cùng nhóm có một giá trị thống nhất; lưu nguồn và dòng gốc tại Bo_sung_thong_tin. Không đè giá đã có.'],
    ['Khác biệt giữa nguồn','Mọi trường/giá gốc được giữ trong Nguon_doi_chieu. Can_xac_minh ghi những điểm cần kiểm tra, không tự quyết giá đúng.'],
    ['Tên dự án sếp sửa','Chỉ áp dụng tên trên bảng tổng hợp khi STT trong sàn và số căn khớp danh mục ẩn. Các ánh xạ thay tên được liệt kê bên dưới. Không tự đoán tên gần giống.'],
    ['Các sheet khác của file gốc','File này là kết quả lọc bảng căn. File gốc được giữ nguyên với các sheet báo cáo, tài liệu và lịch sử khác; không tái tính lịch sử cào.'],
  ])add(rules,[label,text],72);
  add(rules,['Ánh xạ tên dự án','Nguồn | tên cũ → tên trong mẫu']);
  for(const [src,old,name,rank,count]of nameChanges)add(rules,['Đổi tên theo mẫu',`${src} | ${old} → ${name} | STT ${rank}, số căn ${count}`],48);
  finalize(rules);
  console.log(`Writing ${kept.length} representatives and ${records.length} source rows...`);
  fs.mkdirSync(path.dirname(destination),{recursive:true});await wb.xlsx.writeFile(destination);
  if(crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')!==sourceHash)throw new Error('Source file changed');
  const evidence={...counts,sourceHash,nameChanges,output:destination,groupsWithoutRepresentative:groups.filter(g=>!g.representative).length};
  fs.writeFileSync(destination.replace(/\.xlsx$/i,'_kiem_tra.json'),JSON.stringify(evidence,null,2));
  console.log(JSON.stringify(evidence));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exit(1)});
