'use strict';
const assert = require('node:assert/strict');
const {createProjectTools} = require('./project-tools');

let next = 0;
function item(name,type,parent,file='',sequence=false) {
  const id = String(++next);
  const row = {name,type,parent,items:[],getId:() => id,getParentBin(){return this.parent;},
    getItems:async () => [...row.items],isSequence:async () => sequence,isOffline:async () => false,
    getMediaFilePath:async () => file,
    createRemoveItemAction:child => () => {
      assert.equal(child.parent,row);
      row.items.splice(row.items.indexOf(child),1);
    },
    createBinAction:name => () => item(name,2,row),
    createMoveItemAction:(child,dest) => () => {
      assert.equal(child.parent,row);
      row.items.splice(row.items.indexOf(child),1);
      dest.items.push(child);
      child.parent=dest;
    }};
  if(parent)parent.items.push(row);
  return row;
}
async function main() {
  const root = item('Project',2);
  const untouched = item('Video',2,root);
  const nikasi = item('06 - Nikasi',2,untouched);
  const manual = item('Manual',2,root);
  const nested = item('Nested',2,manual);
  const pool = item('Camera',2,root);
  const foot = item('Clip.mov',1,pool,'/media/Clip.mov');
  item('Clip Duplicate.mov',1,untouched,'/media/Clip.mov');
  const sequenceItem = item('Final',1,root,'',true);
  const sequence = {name:'Final',getProjectItem:async()=>sequenceItem,getFrameSize:async()=>({width:1080,height:1920}),
    getTimebase:async()=>8467200000,getEndTime:async()=>({seconds:15}),getVideoTrackCount:async()=>1,getAudioTrackCount:async()=>0,
    getVideoTrack:async()=>({getTrackItems:()=>[{getProjectItem:async()=>foot}]})};
  let opened;
  const project = {guid:'qa',getRootItem:async()=>root,getSequences:async()=>root.items.includes(sequenceItem) || sequenceItem.parent.items.includes(sequenceItem) ? [sequence] : [],
    openSequence:async sequence=>{opened=sequence;return true;},lockedAccess:fn=>fn(),executeTransaction(fn){
      const actions=[];fn({addAction:action=>actions.push(action)});actions.forEach(action=>action());return true;
    }};
  const cast={cast:x=>x};
  const exports = [];
  const tools=createProjectTools({Constants:{ProjectItemType:{BIN:2},TrackItemType:{CLIP:1},ExportType:{QUEUE_TO_AME:1}},
    EncoderManager:{
      getExportFileExtension:async()=>'.mp4',
      getManager:()=>({isAMEInstalled:true,exportSequence:async (...args)=>{exports.push(args);return true;}})
    },
    Project:{getActiveProject:async()=>project},
    ProjectUtils:{getSelection:async()=>({getItems:async()=>[foot,foot]})},FolderItem:cast, ProjectItem:cast, ClipProjectItem:cast});
  const rows=await tools.sequences();
  assert.equal(rows.rows[0].kind,'Main');
  assert.equal(rows.rows[0].fps,30);
  await tools.openSequence(sequenceItem.getId(),rows.key);
  assert.equal(opened,sequence);
  const plan=await tools.sort('Sequences',true);
  assert.equal(plan.count,1);
  await assert.rejects(tools.sort('Sequences',true,{...plan,signature:'stale'}),/changed/);
  assert.equal((await tools.sort('Sequences',true,plan)).moved,1);
  assert.equal(sequenceItem.parent.name,'05_SEQUENCES');
  assert.equal(await tools.replay('undo',false,true),1);
  assert.equal(sequenceItem.parent,root);
  assert.equal(await tools.replay('redo',false),1);
  const footagePlan=await tools.sort('Footage',true);
  assert.equal(footagePlan.count,1);
  assert.equal((await tools.sort('Footage',true,footagePlan)).moved,1);
  assert.equal(foot.parent,pool);
  assert.equal(pool.parent.name,'01_FOOTAGE');
  await assert.rejects(tools.move([pool.getId()],pool.getId(),false,'qa'),/itself/);
  assert.equal(await tools.move([pool.getId()],untouched.getId(),true,'qa'),1);
  assert.equal(foot.parent,untouched);
  assert.equal(await tools.replay('undo',false),1);
  assert.equal(foot.parent,pool);
  const chosen = await tools.projectSelection();
  assert.deepEqual(chosen,{key:'qa',ids:[foot.getId()]});
  const groups = await tools.destinationBins(chosen.key,[]);
  assert(groups.bins.some(bin => bin.name === 'Manual'));
  const child = await tools.destinationBins(chosen.key,[manual.getId()]);
  assert.deepEqual(child,{path:['Project Root','Manual'],bins:[{name:'Nested',id:nested.getId()}]});
  assert.equal(await tools.move(chosen.ids,child.bins[0].id,false,chosen.key),1);
  assert.equal(foot.parent,nested);
  assert.equal(await tools.replay('undo',false),1);
  assert.equal((await tools.destinationBins(chosen.key,[untouched.getId()])).bins[0].id,nikasi.getId());
  await assert.rejects(tools.destinationBins('different project',[]),/changed/);
  const allBins = await tools.allDestinationBins(chosen.key);
  assert(allBins.some(bin => bin.path === 'Manual / Nested' && bin.id === nested.getId()));
  assert(allBins.some(bin => bin.path === 'Video / 06 - Nikasi'));
  const health=await tools.health();
  assert.equal(health.incomplete,false);
  assert.deepEqual(health.duplicates,[['Clip Duplicate.mov','Clip.mov']]);
  assert.deepEqual(health.unused,['Clip Duplicate.mov']);
  const missing = item('Missing.mov',1,nested);
  missing.isOffline = async () => true;
  missing.getMediaFilePath = async () => { throw Error('Path unavailable'); };
  const offline = await tools.offlineMedia();
  assert.deepEqual(offline.rows.map(row=>row.id),[missing.getId()]);
  await assert.rejects(tools.removeItems([missing.getId()], 'another project', 'offline'),/changed/);
  await assert.rejects(tools.removeItems([missing.getId(),foot.getId()],offline.key,'offline'),/changed/);
  assert(nested.items.includes(missing));
  missing.isOffline = async () => false;
  await assert.rejects(tools.removeItems([missing.getId()],offline.key,'offline'),/changed/);
  missing.isOffline = async () => true;
  assert.deepEqual(await tools.removeItems([missing.getId()],offline.key,'offline'),{removed:1,requested:1});
  assert.equal((await tools.offlineMedia()).rows.length,0);
  const output = {createFolder:async name=>({name,nativePath:'/Exports/'+name})};
  const exported = await tools.exportSequences([sequenceItem.getId()],rows.key,{nativePath:'/Preset.epr'},output);
  assert.deepEqual(exports,[[sequence,1,'/Exports/'+exported.folder+'/1 - Final.mp4','/Preset.epr',true]]);
  assert.equal(exported.queued,1);
  assert.deepEqual(await tools.removeItems([sequenceItem.getId()],rows.key,'sequences'),{removed:1,requested:1});
  assert.equal((await tools.sequences()).rows.length,0);
  assert(pool.items.includes(foot));
  console.log('PASS · sequence info/open, category sort and stale guard, nested folder preservation, merge, undo/redo, health, offline media removal, sequence removal and full export');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
