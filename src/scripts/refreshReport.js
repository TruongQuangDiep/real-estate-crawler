const {spawn}=require('child_process');
const path=require('path');
const steps=[
  {name:'Cào dữ liệu và lưu lịch sử',file:path.resolve(__dirname,'../index.js'),args:['--refresh']},
  {name:'Khôi phục link từ ID Drive đã lưu',file:path.join(__dirname,'repairDriveLinks.js'),args:[]},
  {name:'Xuất Excel từ CSDL vừa cập nhật',file:path.join(__dirname,'exportExcel.js'),args:[]},
];
function runNode(step){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[step.file,...step.args],{stdio:'inherit',cwd:path.resolve(__dirname,'../..')});
    child.once('error',reject);
    child.once('exit',(code,signal)=>code===0?resolve():reject(new Error(`${step.name}: ${signal||`exit code ${code}`}`)));
  });
}
async function refreshReport(run=runNode){
  for(const step of steps){console.log(`\n[ReportRefresh] ${step.name}`);await run(step);}
  console.log('[ReportRefresh] Đã cào, cập nhật lịch sử và xuất Excel. Kiểm tra thời điểm từng nguồn và các ngoại lệ trong file. Tác vụ này không tải lại file Drive.');
}
if(require.main===module)refreshReport().catch(error=>{
  console.error(`[ReportRefresh] Đã dừng: ${error.message}. Các bước sau chưa được chạy; file cũ không phải kết quả hoàn tất của lần này.`);
  process.exitCode=1;
});
module.exports={refreshReport};
