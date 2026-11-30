const { extractExtendedFields } = require('./unitFields');

const identity = u => JSON.stringify([u.source, u.project_name, u.unit_code]);
const textFields = ['subdivision','building','floor','unit_type','direction','delivery_standard','bank_support','price_list_url'];
const urlFields = ['image_urls','document_urls','floor_plan_urls','layout_image_urls','project_image_urls'];
const extendedFields = ['axis','frontWidth','hisaleQuyCan','hisaleQuyHot','hisaleQuyCdt',
  'vhubQuyDocQuyen','vhubQuyChung','vhubQuyCheo','saleproQuyDocQuyenAn','saleproQuyCheo','saleproQuyThuong'];
const priceFields = ['price','price_tts','price_loan','price_tttd','unit_price'];
const fieldLabels = {price:'Giá niêm yết',price_tts:'Giá thanh toán sớm',price_loan:'Giá vay',price_tttd:'Giá TTTĐ',unit_price:'Đơn giá/m²',
  status:'Trạng thái',listing_state:'Quan sát trên nguồn',subdivision:'Phân khu',building:'Tòa',floor:'Tầng',unit_type:'Loại căn',direction:'Hướng',
  delivery_standard:'Bàn giao',bank_support:'Hỗ trợ ngân hàng',price_list_url:'Link bảng giá nguồn',area_land:'DT đất/thông thủy',area_build:'DT XD/tim tường',
  image_urls:'Link ảnh',document_urls:'Link tài liệu',floor_plan_urls:'Link mặt bằng',layout_image_urls:'Link layout',project_image_urls:'Link ảnh dự án',
  source_documents:'Link bảng tính trong dữ liệu nguồn',axis:'Trục',frontWidth:'Mặt tiền',
  hisaleQuyCan:'HiSale - Quỹ căn',hisaleQuyHot:'HiSale - Quỹ HOT',hisaleQuyCdt:'HiSale - Quỹ CĐT',
  vhubQuyDocQuyen:'VHub - Quỹ độc quyền',vhubQuyChung:'VHub - Quỹ chung',vhubQuyCheo:'VHub - Quỹ chéo',
  saleproQuyDocQuyenAn:'SalePro - Quỹ độc quyền + Ẩn',saleproQuyCheo:'SalePro - Quỹ chéo',saleproQuyThuong:'SalePro - Quỹ thưởng'};
const urlList = values => JSON.stringify([...new Set((values || []).filter(v=>typeof v==='string' && v.trim()).map(v=>v.trim()))].sort());
function snapshot(u) {
  const e = extractExtendedFields(u);
  return { price: u.price ?? 0, price_tts: u.price_tts ?? 0, price_loan: e.priceLoan,
    price_tttd: e.priceTttd, unit_price: e.unitPrice, status: u.status || '', listing_state: u.listing_state || 'active',
    ...Object.fromEntries(textFields.map(k=>[k,String(u[k]??'').trim()])),
    area_land:Number(u.area_land)||0,area_build:Number(u.area_build)||0,
    ...Object.fromEntries(urlFields.map(k=>[k,urlList(u[k])])),
    source_documents:urlList([u.raw_data?.xSaleLinkFull,u.raw_data?.xSaleLinkSummary]),
    ...Object.fromEntries(extendedFields.map(k=>[k,e[k]??''])),
  };
}
function changes(before, after) {
  return Object.fromEntries(Object.keys(after).filter(k => before[k] !== after[k])
    .map(k => [k, { before: before[k], after: after[k] }]));
}
// Append the event in the same atomic update as the current price/status.
// Raw payloads and media are deliberately excluded from the event log.
async function trackedBulkWrite(Unit, ops, options = {}) {
  const updates = ops.filter(o => o.updateOne?.update?.$set?.raw_data);
  if (!updates.length) return Unit.bulkWrite(ops, options);
  const existing = await Unit.find({ $or: updates.map(o => o.updateOne.filter) })
    .select(['source','project_name','unit_code','price','price_tts','status','raw_data','tracking_started_at','listing_state',
      ...textFields,...urlFields,'area_land','area_build'].join(' ')).lean();
  const old = new Map(existing.map(u => [identity(u), u]));
  const now = new Date();
  for (const op of updates) {
    const { filter, update } = op.updateOne;
    const previous = old.get(identity(filter));
    update.$set.listing_state = 'active';
    const next = { ...previous, ...filter, ...update.$set };
    const events = [];
    if (previous) {
      const delta = changes(snapshot(previous), snapshot(next));
      if (Object.keys(delta).length) events.push({ at: now, kind: 'CHANGED', changes: delta });
    } else {
      const initial = update.$setOnInsert?.is_notified === true;
      events.push({ at: now, kind: initial ? 'BASELINE' : 'NEW', changes: {}, current: snapshot(next) });
    }
    update.$set.last_seen_at = now;
    if (!previous?.tracking_started_at) update.$set.tracking_started_at = now;
    if (events.length) update.$push = { ...update.$push, change_history: { $each: events } };
    old.set(identity(filter), next);
  }
  return Unit.bulkWrite(ops, options);
}
// Call only after a complete successful scan of this exact source/project scope.
// Never label an absent listing as sold.
async function markMissing(Unit, scope, startedAt) {
  const query = { ...scope, listing_state: { $ne: 'missing' },
    $or: [{ last_seen_at: { $lt: startedAt } }, { last_seen_at: null }] };
  const missing = await Unit.find(query).select('_id').lean();
  if (!missing.length) return;
  const now = new Date();
  await Unit.bulkWrite(missing.map(u => ({ updateOne: { filter: { ...query, _id: u._id }, update: {
    $set: { listing_state: 'missing' }, $push: { change_history: { at: now, kind: 'CHANGED',
      changes: { listing_state: { before: 'active', after: 'missing' } } } },
  } } })), { ordered: false });
}
module.exports = { trackedBulkWrite, snapshot, changes, markMissing, priceFields, fieldLabels };
