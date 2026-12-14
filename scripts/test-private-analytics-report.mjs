import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectReport, createNotionReports, previousWibDay, publishAnalyticsDay } from './report-private-analytics.mjs';
const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const rowId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const day = '2026-12-13';
const verified = { total: 12, origin: 'ID: 12' };
const row = { object: 'page', id:rowId, parent: {type:'data_source_id',data_source_id:id},
  properties: {'Hari WIB':{date:{start:day}}, 'Status sumber': {select:{name:'Terverifikasi'}}, 'Estimasi akses halaman':{number:12}} };
const reply = value => new Response(JSON.stringify(value), { status: 200 });

test('report spans exactly the previous WIB day with adjacent two-hour windows', async () => {
  assert.equal(previousWibDay(new Date('2026-12-13T17:00:00Z')), day);
  const windows = [];
  assert.deepEqual(await collectReport(day, async w => {
    windows.push(w);
    return {groups:[{count:1,dimensions:{clientCountryName:'ID'}}]};
  }), verified);
  assert.equal(windows.length, 12);
  assert.equal(windows[0].start.toISOString(), '2026-12-12T17:00:00.000Z');
  assert.equal(windows[11].end.toISOString(), '2026-12-13T17:00:00.000Z');
  windows.slice(1).forEach((w,i)=>assert.equal(+w.start,+windows[i].end));
  assert.equal(await collectReport(day, async () => 'provider-unavailable'), null);
});

test('first report creates in the exact parent, next run updates the exact page', async () => {
  let calls = [];
  let exists = false;
  const target = createNotionReports({source:id, token:'synthetic', request:async (url, options) => {
    const path = new URL(url).pathname;
    calls.push([path,options.method]);
    assert.equal(options.redirect,'error');
    const body = JSON.parse(options.body);
    if (path.endsWith('/query')) {
      assert.equal(body.filter.date.equals, day);
      return reply({has_more:false, results:exists?[row]:[]});
    }
    if (options.method === 'POST') {
      assert.equal(body.parent.data_source_id,id);
      exists = true;
    } else assert.equal(path, '/v1/pages/' + rowId);
    assert.equal(body.properties['Estimasi akses halaman'].number,12);
    return reply(row);
  }});
  assert.equal(await target.write(day,verified),'report-saved');
  assert.equal(await target.write(day,verified),'report-saved');
  assert.deepEqual(calls.filter(([p])=>p.includes('/pages')), [['/v1/pages','POST'],['/v1/pages/'+rowId,'PATCH']]);
  assert.equal(await target.write(day,null),'unchanged');
});

test('ambiguous or cross-database rows are not written', async () => {
  for (const results of [[row,row],[{...row,parent:{type:'data_source_id',data_source_id:rowId}}]]) {
    const target = createNotionReports({source:id, token:'synthetic', request:async (url) => {
      assert.ok(url.endsWith('/query'));
      return reply({has_more:false,results});
    }});
    await assert.rejects(target.write(day,verified), /ambiguous-notion-destination/);
  }
});

test('manual test is written by title with no day and never overwrites a dated report', async () => {
  const title = 'Uji manual · 2026-12-13 14:00 sampai 2026-12-13 16:00 WIB';
  const item = { ...row, properties: { ...row.properties, 'Hari WIB':{date:null},
    Laporan:{title:[{plain_text:title}]} } };
  const target = createNotionReports({source:id, token:'synthetic', request:async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith('/query')) {
      assert.deepEqual(body.filter,{property:'Laporan',title:{equals:title}});
      return reply({has_more:false, results:[]});
    }
    assert.equal(options.method,'POST');
    assert.equal(body.properties['Hari WIB'],undefined);
    assert.equal(body.properties.Laporan.title[0].text.content,title);
    return reply(item);
  }});
  assert.equal(await target.write(day,verified,{smokeTitle:title}),'manual-test-row-verified');
  const nope = createNotionReports({source:id, token:'synthetic', request:async (url)=>{
    assert.ok(url.endsWith('/query'));
    return reply({has_more:false,results:[row]});
  }});
  await assert.rejects(nope.write(day,verified,{smokeTitle:title}), /ambiguous-notion-destination/);
});

test('a later scheduled attempt leaves a verified daily report untouched', async () => {
  const notion = {
    lookup: async date => { assert.equal(date, day); return row; },
    write: async () => assert.fail('no second write'),
  };
  assert.deepEqual(await publishAnalyticsDay({ day, notion, readWindow: async () => assert.fail('no second collection') }),
    ['report-already-verified', false]);
});

test('a later attempt retries incomplete data for the same day', async () => {
  const notion = {
    lookup: async () => ({properties:{'Status sumber':{select:{name:'Tidak tersedia'}}}}),
    write: async (date, report) => { assert.equal(date,day); assert.deepEqual(report,{total:0,origin:''}); return 'report-saved'; },
  };
  assert.deepEqual(await publishAnalyticsDay({ day, notion, readWindow: async () => ({groups:[]}) }),
    ['report-saved', false]);
});
