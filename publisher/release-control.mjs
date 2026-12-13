// Private, protocol-neutral editorial control. Do not expose this module as a public endpoint.
const digest = /^[a-f0-9]{64}$/;
const requestId = /^[a-z0-9-]{1,80}$/;
const maxRecords = 512;
const canonicalDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const hex = value => typeof value === 'string' && digest.test(value);

function clean(raw) {
  if (!raw || !['approve','revoke','activate'].includes(raw.action) ||
      typeof raw.id !== 'string' || !requestId.test(raw.id) ||
      !hex(raw.version) || !hex(raw.bundle) || !Number.isSafeInteger(raw.generation) ||
      raw.generation < 0 || raw.generation >= maxRecords) throw new TypeError('Invalid release command');
  return {action:raw.action,id:raw.id,version:raw.version,bundle:raw.bundle,generation:raw.generation};
}
const sameCommand = (a,b) => JSON.stringify(a) === JSON.stringify(b);

function next(state, seenVersions, command, time) {
  if (command.generation !== state.generation) return 'stale-view';
  const previous = seenVersions.get(command.version);
  if (command.action === 'approve') {
    if (previous) return 'version-already-used';
    if (state.pending) return 'pending-release-exists';
    if (state.active.bundle === command.bundle) return 'already-active';
    return {...state,generation:state.generation+1,pending:{version:command.version,bundle:command.bundle}};
  }
  if (previous === 'activate') return 'already-published';
  if (previous === 'revoke') return 'already-revoked';
  if (state.pending?.version !== command.version || state.pending?.bundle !== command.bundle) return 'not-approved';
  return {
    generation:state.generation+1,
    pending:null,
    active:command.action==='activate'
      ? {version:command.version,bundle:command.bundle,publishedAt:time}
      : state.active,
  };
}

export function createReleaseControl({store, baseline, now=()=>new Date().toISOString()}) {
  if (!hex(baseline)) throw new TypeError('Invalid baseline identity');
  async function scan() {
    let state={generation:0,pending:null,active:{version:null,bundle:baseline,publishedAt:null}};
    const operations=new Map(), versions=new Map();
    for(let slot=1;slot<=maxRecords+1;slot++){
      const record=await store.read(slot); // Only a confirmed not-found may be null.
      if(record===null)return {state,operations,versions};
      if(slot>maxRecords || record?.slot!==slot || !canonicalDate(record?.time)) throw Error('Invalid or full control journal');
      const command=clean(record.command);
      if(operations.has(command.id))throw Error('Duplicate journal operation');
      const updated=next(state,versions,command,record.time);
      if(typeof updated==='string')throw Error('Invalid journal transition: '+updated);
      state=updated;
      operations.set(command.id,{command,time:record.time,slot});
      versions.set(command.version,command.action);
    }
  }
  function replay(view,command) {
    const r=view.operations.get(command.id);
    if(!r)return null;
    if(!sameCommand(r.command,command))return {result:'request-id-conflict',state:view.state};
    return {result:'committed',receipt:r,state:view.state};
  }
  return {
    status:async()=> (await scan()).state,
    async inspect(input) {
      const command=clean(input);
      const view=await scan();
      const recorded=replay(view,command);
      if(recorded)return recorded;
      const trial=next(view.state,view.versions,command,'');
      return {result:typeof trial==='string' ? trial : 'eligible',state:view.state};
    },
    async execute(input) {
      const command=clean(input);
      let view=await scan();
      const existing=replay(view,command);
      if(existing)return existing;
      const time=now();
      if(!canonicalDate(time))throw Error('Invalid release clock');
      const target=next(view.state,view.versions,command,time);
      if(typeof target==='string')return {result:target,state:view.state};
      const slot=target.generation;
      try { await store.createIfAbsent(slot,{slot,command,time}); } catch { /* response may have been lost after commit */ }
      view=await scan();
      return replay(view,command) ?? {result:view.state.generation >= slot ? 'stale-view' : 'unconfirmed',state:view.state};
    },
  };
}

