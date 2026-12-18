'use strict';

const assert = require('node:assert/strict');
const {ceremonies,createOrganizer,inferCeremony} = require('./organizer.js');

let nextId = 0;
function bin(name, parent) {
  const items = [];
  const result = {
    name, type:2, getId:() => String(++nextId),
    getItems:async () => [...items], createBinAction:n => () => bin(n,result),
    createMoveItemAction:(item,destination) => () => {item.moveTo(destination);},
    createRenameBinAction:n => () => { result.name = n; },
    items
  };
  const id = result.getId();
  result.getId = () => id;
  if (parent) parent.items.push(result);
  return result;
}
function clip(name, path, parent) {
  const id = String(++nextId);
  let location = parent;
  const item = {
    name,type:1,getId:() => id,getParentBin:() => location,
    getMediaFilePath:async () => path,isSequence:async () => false,
    moveTo(destination) {
      location.items.splice(location.items.indexOf(this),1);
      destination.items.push(this);
      location = destination;
    }
  };
  parent.items.push(item);
  return item;
}

async function test() {
  const root = bin('Root');
  const eventBin = bin('Haldi camera',root);
  const footage = clip('C0001.MP4','/shoot/C0001.MP4',eventBin);
  const song = clip('Haldi song.mp3','/songs/Haldi song.mp3',root);
  const unknown = clip('C0002.MP4','/shoot/C0002.MP4',root);
  const light = clip('SCW Manual Overlay 03.mov','/stock/Light Leak.mov',root);
  const layer = clip('My grade','',root);
  const project = {
    getRootItem:async () => root,
    getSequences:async () => [{
      getVideoTrackCount:async () => 1,
      getVideoTrack:async () => ({
        getTrackItems:() => [{isAdjustmentLayer:async () => true,getProjectItem:async () => layer}]
      })
    }],
    lockedAccess:callback => callback(),
    executeTransaction(callback) {
      const actions = [];
      callback({addAction:action => actions.push(action)});
      actions.forEach(action => action());
      return true;
    }
  };
  const cast = {cast:item => item};
  const ppro = {FolderItem:cast,ClipProjectItem:cast,ProjectItem:cast,
    Constants:{ProjectItemType:{BIN:2},TrackItemType:{CLIP:1}},
    Project:{getActiveProject:async () => project}};
  const api = createOrganizer(ppro);
  assert.equal(ceremonies.length,19);
  assert.equal(inferCeremony('Bride & Groom Entry.mov',[],'').event.name,'Bride & Groom Entry');
  assert.equal(inferCeremony('05 - नाछू',[],'').event.name,'Nachhu');
  assert.equal(inferCeremony('Haldi Mehndi.mov',[],'').ambiguous,true);
  const selection = await api.createWeddingBins(ceremonies.slice(0,2),ceremonies.slice(1,2));
  assert.deepEqual(selection,{created:7,video:2,music:1});
  assert.equal((await api.createWeddingBins(ceremonies.slice(0,2),ceremonies.slice(1,2))).created,0);
  const result = await api.autoSort();
  assert.equal(result.moved,5);
  assert.equal(footage.getParentBin().name,song.getParentBin().name);
  assert.equal(unknown.getParentBin().name,'Unassigned');
  assert.equal(light.getParentBin().name,'Overlays & Effects');
  assert.equal(layer.getParentBin().name,'Adjustment Layers');
  assert.equal((await api.autoSort()).moved,0);
  const named = await api.createNamedBins('Game\n Sequence \r\nDashboard\nGAME\n');
  assert.deepEqual(named,{created:3,existing:0,duplicates:1});
  assert.deepEqual((await api.createNamedBins('game\nSequence')),{created:0,existing:2,duplicates:0});
  await assert.rejects(api.createNamedBins('\n  '),/at least one/);
  const paired = await api.insertPairedBins('Puja\nReception','2');
  assert.deepEqual(paired,{pairs:2,position:2,renamed:2});
  for (const name of ['Video','Music']) {
    const parent = root.items.find(item => item.name === name);
    assert(parent.items.some(item => item.name === '02 - Puja'));
    assert(parent.items.some(item => item.name === '03 - Reception'));
    assert(parent.items.some(item => item.name === '04 - Haldi'));
  }
  assert.equal(footage.getParentBin().name,'04 - Haldi');
  assert.equal((await api.insertPairedBins('Closing','')).position,5);
  await assert.rejects(api.insertPairedBins('Puja',''),/already exists/);
  await assert.rejects(api.insertPairedBins('New','99'),/serial position/);
  console.log('PASS · library, independent bin counts, repeat, ceremony matching, unassigned, overlays and adjustment layers');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
