const {projectKey,codeKey}=require('./duplicateCandidates');
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'D').toUpperCase().replace(/[^A-Z0-9]/g,'');
const present=v=>v!==null&&v!==undefined&&v!==''&&v!=='-';
const positive=v=>typeof v==='number'&&v>0&&Number.isFinite(v);
const floor=v=>/^\d+$/.test(String(v??''))?String(Number(v)):norm(v);
function pair(a,b){
  const reasons=[];let support=0;
  for(const [key,label,normalize] of [['building','tòa',norm],['floor','tầng',floor],['axis','trục',norm]]) {
    if(present(a[key])&&present(b[key])&&normalize(a[key])!==normalize(b[key]))reasons.push(`Khác ${label}`);
  }
  for(const [key,label]of[['land','DT đất/thông thủy'],['build','DT XD/tim tường']])if(positive(a[key])&&positive(b[key])){
    if(Math.abs(a[key]-b[key])>Math.max(0.1,Math.max(a[key],b[key])*0.002))reasons.push(`Lệch ${label}`);
    else support++;
  }
  if(a.segment&&b.segment&&a.segment!==b.segment)reasons.push('Khác cao/thấp tầng');
  if(!support)reasons.push('Thiếu diện tích chung để đối chiếu');
  if(a.manual==='yes'&&b.manual==='yes')reasons.push('Cả hai dòng đều được đánh dấu Yes');
  return {ok:reasons.length===0,reasons};
}
function eligible(r){
  const code=codeKey(r.code);
  return projectKey(r.project)&&/\d/.test(code)&&!/UNKNOWN|UNDEFINED|NULL/.test(code)&&!/[,+;&/]|\s[-–—]\s/.test(r.code||'');
}
function rank(r){return (r.manual==='yes'?100000:0)+(r.rejected?-100000:0)+(r.observed?1000:0)+r.score;}
function deduplicate(records){
  const buckets=new Map();
  for(const r of records){
    r.rejected=r.manual==='no'||(r.strike&&r.manual!=='yes');
    const key=eligible(r)?JSON.stringify([projectKey(r.project),codeKey(r.code)]):`INCOMPLETE:${r.row}`;
    if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(r);
  }
  const groups=[];let bucketNumber=0;
  for(const members of buckets.values()){
    const bucketId=`DX${String(++bucketNumber).padStart(5,'0')}`;
    const clusters=[];
    for(const r of [...members].sort((a,b)=>rank(b)-rank(a)||a.row-b.row)){
      const compatible=clusters.filter(c=>c.every(m=>pair(r,m).ok));
      // Do not join multiple possible clusters through an ambiguous bridge.
      if(compatible.length===1)compatible[0].push(r);else clusters.push([r]);
    }
    const reasons=new Set();
    if(clusters.length>1&&members.length>1)for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++)
      for(const why of pair(members[i],members[j]).reasons)reasons.add(why);
    for(const cluster of clusters){
      const allowed=cluster.filter(r=>!r.rejected);
      const representative=allowed.sort((a,b)=>rank(b)-rank(a)||a.row-b.row)[0]||null;
      groups.push({id:`LC${String(groups.length+1).padStart(5,'0')}`,bucketId,members:cluster,representative,
        review:reasons.size>0||!representative,reasons:[...reasons,...(!representative?['Toàn nhóm bị đánh dấu bỏ/gạch; cần xác nhận không mất căn']:[])]});
    }
  }
  return groups;
}
module.exports={deduplicate,pair,present,positive,norm};
