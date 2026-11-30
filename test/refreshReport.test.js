const assert=require('assert/strict');
const path=require('path');
const {refreshReport}=require('../src/scripts/refreshReport');
(async()=>{
  const steps=[];await refreshReport(async step=>steps.push([path.basename(step.file),step.args]));
  assert.deepEqual(steps,[['index.js',['--refresh']],['repairDriveLinks.js',[]],['exportExcel.js',[]]]);
  let called=0;await assert.rejects(refreshReport(async()=>{called++;throw new Error('PARTIAL crawl');}),/PARTIAL/);
  assert.equal(called,1);
  called=0;await assert.rejects(refreshReport(async()=>{called++;if(called===2)throw new Error('repair failed');}),/repair failed/);
  assert.equal(called,2);
  console.log('Refresh workflow: correct order and no export after a failed prerequisite passed.');
})().catch(e=>{console.error(e);process.exit(1)});
