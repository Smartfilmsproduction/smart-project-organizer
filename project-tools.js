'use strict';

const categories = {
  Footage: /\.(mp4|mov|mxf|avi|mts|m2ts|r3d|braw|crm|mkv|mpg|mpeg|webm|m4v|wmv)$/i,
  Audio: /\.(wav|mp3|m4a|aiff?|flac|aac|ogg|opus|wma)$/i,
  Graphics: /\.(mogrt|psd|ai|aegraphic|aep)$/i,
  Images: /\.(jpe?g|png|gif|tiff?|bmp|webp|heic|exr)$/i
};
const destination = {
  Footage:'01_FOOTAGE',Audio:'02_AUDIO',Graphics:'03_GRAPHICS',Images:'04_IMAGES',
  Sequences:'05_SEQUENCES',Exports:'06_EXPORTS',Archive:'07_ARCHIVE',Other:'08_OTHER'
};
const rootId = '@root';

function createProjectTools(ppro) {
  const binType = ppro.Constants.ProjectItemType.BIN;
  const asFolder = item => ppro.FolderItem.cast(item);
  const asItem = item => typeof item.getId === 'function' ? item : ppro.ProjectItem.cast(item);
  const id = item => String(asItem(item).getId());
  const history = new Map();

  async function active() {
    const project = await ppro.Project.getActiveProject();
    if (!project) throw Error('Open a Premiere project first.');
    const root = await project.getRootItem();
    const key = project.guid?.toString() || id(root);
    return {project,root,key};
  }

  async function projectSelection(expectedKey) {
    const state = await active();
    if (expectedKey && expectedKey !== state.key) throw Error('The active project changed. Refresh the browser.');
    const selection = await ppro.ProjectUtils.getSelection(state.project);
    const items = selection ? await selection.getItems() : [];
    return {key:state.key,ids:[...new Set(items.map(id))]};
  }

  async function destinationBins(key, trail) {
    const state = await active();
    if (state.key !== key) throw Error('The active project changed. Select the clips again.');
    let parent = state.root;
    const path = ['Project Root'];
    for (const folderId of trail) {
      const child = (await parent.getItems()).find(item => item.type === binType && id(item) === folderId);
      if (!child) throw Error('This bin is no longer in the project. Open Move To again.');
      path.push(child.name);
      parent = asFolder(child);
    }
    const bins = (await parent.getItems()).filter(item => item.type === binType)
      .map(item => ({id:id(item),name:item.name}))
      .sort((a,b) => a.name.localeCompare(b.name,undefined,{numeric:true}));
    return {path,bins};
  }

  async function allDestinationBins(key) {
    const state = await active();
    if (state.key !== key) throw Error('The active project changed. Select the clips again.');
    const bins = [];
    async function visit(parent, path) {
      for (const item of await parent.getItems()) {
        if (item.type !== binType) continue;
        const next = [...path,item.name];
        bins.push({id:id(item),path:next.join(' / ')});
        await visit(asFolder(item),next);
      }
    }
    await visit(state.root,[]);
    return bins.sort((a,b) => a.path.localeCompare(b.path,undefined,{numeric:true}));
  }

  function commit(project, title, write) {
    let ok;
    project.lockedAccess(() => { ok = project.executeTransaction(write,title); });
    if (!ok) throw Error('Premiere could not complete “' + title + '”.');
  }

  async function inspect() {
    const context = await active();
    const rows = [], byId = new Map();
    async function visit(parent, parentId, path) {
      for (const item of await parent.getItems()) {
        const row = {id:id(item),name:item.name,parentId,path:path.join(' / '),item,parent,
          type:'Other',file:'',offline:null};
        rows.push(row);
        byId.set(row.id,row);
        if (item.type === binType) {
          row.type = 'Folder';
          row.folder = asFolder(item);
          await visit(row.folder,row.id,[...path,row.name]);
          continue;
        }
        let clip;
        try { clip = ppro.ClipProjectItem.cast(item); } catch (_) {}
        if (!clip) continue;
        try {
          if (await clip.isSequence()) { row.type = 'Sequences'; continue; }
        } catch (_) { continue; }
        try {
          if (typeof clip.isOffline === 'function') row.offline = await clip.isOffline();
        } catch (_) {}
        try { row.file = String(await clip.getMediaFilePath() || ''); } catch (_) {}
        if (!row.file) continue;
        const category = Object.keys(categories).find(type => categories[type].test(row.file));
        if (category) row.type = category;
        if (/(?:^|\/)exports?(?:\/|$)/i.test(row.file)) row.type = 'Exports';
        else if (/(?:^|\/)archives?(?:\/|$)/i.test(row.file)) row.type = 'Archive';
      }
    }
    await visit(context.root,rootId,[]);
    return {...context,rows,byId};
  }

  function asDestination(state, targetId) {
    if (targetId === rootId) return state.root;
    const target = state.byId.get(targetId);
    if (!target?.folder) throw Error('The destination bin is no longer available.');
    return target.folder;
  }

  async function createBin(context,parent,name) {
    name = String(name).trim();
    if (!name) throw Error('Enter a bin name.');
    function lookup(items) {
      return items.find(item => item.type === binType && item.name.toLowerCase() === name.toLowerCase());
    }
    let result = lookup(await parent.getItems());
    if (!result) {
      commit(context.project,'Create Project Organizer bin',actions => actions.addAction(parent.createBinAction(name,false)));
      result = lookup(await parent.getItems());
    }
    if (!result) throw Error('Premiere did not confirm bin creation.');
    return asFolder(result);
  }

  function stateHistory(key) {
    if (!history.has(key)) history.set(key,{undo:[],redo:[]});
    return history.get(key);
  }

  function record(state, title, moves) {
    const stack = stateHistory(state.key);
    stack.undo.push({title,moves});
    stack.redo = [];
    return moves.length;
  }

  function performMoves(state, title, moves) {
    if (!moves.length) return 0;
    for (const move of moves) {
      let ancestor = move.to;
      while (ancestor !== rootId) {
        if (ancestor === move.row.id) throw Error('A folder cannot be moved into itself or a child.');
        ancestor = state.byId.get(ancestor)?.parentId || rootId;
      }
    }
    const actionsToRun = moves.map(({row,to}) => ({row,folder:asDestination(state,to)}));
    commit(state.project,title,actions => {
      for (const {row,folder} of actionsToRun) actions.addAction(row.parent.createMoveItemAction(row.item,folder));
    });
    for (const {row,folder} of actionsToRun) {
      if (id(asItem(row.item).getParentBin()) !== id(folder)) throw Error('Premiere did not confirm all moves. Refresh before retrying.');
    }
    return moves.length;
  }

  async function move(selection, target, merge, key, offlineOnly = false) {
    const state = await inspect();
    if (state.key !== key) throw Error('The active project changed. Refresh the browser.');
    if (offlineOnly && selection.some(itemId => state.byId.get(itemId)?.offline !== true)) {
      throw Error('The offline selection changed. Refresh the list and select the items again.');
    }
    asDestination(state,target);
    const ids = new Set(selection);
    const selected = selection.map(itemId => state.byId.get(itemId)).filter(Boolean).filter(row => {
      let parent = row.parentId;
      while (parent !== rootId) {
        if (ids.has(parent)) return false;
        parent = state.byId.get(parent)?.parentId || rootId;
      }
      return true;
    });
    const rows = merge ? selected.flatMap(row => row.folder && row.id !== target
      ? state.rows.filter(child => child.parentId === row.id) : []) : selected;
    const moves = rows.filter(row => row.parentId !== target).map(row => ({row,to:target}));
    if (!moves.length) return 0;
    const title = merge ? 'Merge bin contents' : 'Move project items';
    performMoves(state,title,moves);
    return record(state,title,moves.map(({row,to}) => ({id:row.id,from:row.parentId,to})));
  }

  function topFolder(state,row) {
    let parent = row;
    while (parent.parentId !== rootId) parent = state.byId.get(parent.parentId);
    return parent;
  }

  function categoryPlan(state,type,preserve) {
    const groups = new Map(), memberCounts = new Map(), nonFile = [];
    for (const row of state.rows) {
      if (row.folder) continue;
      const top = topFolder(state,row);
      memberCounts.set(top.id,(memberCounts.get(top.id) || 0) + 1);
      if (type !== 'All' && row.type !== type) continue;
      if (!row.file && row.type !== 'Sequences') {nonFile.push(row);continue;}
      if (top.name === destination[row.type]) continue;
      const candidate = {row,type:row.type};
      if (!groups.has(top.id)) groups.set(top.id,[]);
      groups.get(top.id).push(candidate);
    }
    const pending = [];
    for (const group of groups.values()) {
      const top = topFolder(state,group[0].row);
      const classified = new Set(group.map(entry => entry.type));
      const reserved = Object.values(destination).includes(top.name) ||
        ['Video','Music','Adjustment Layers','Overlays & Effects'].includes(top.name);
      if (preserve && top.folder && !reserved && classified.size === 1 && group.length === memberCounts.get(top.id)) {
        pending.push({row:top,type:group[0].type});
      } else {
        for (const entry of group) {
          if (preserve && entry.row.parentId !== rootId) continue;
          if (reserved && entry.row.type !== 'Sequences') continue;
          pending.push(entry);
        }
      }
    }
    return {pending,skipped:nonFile.length};
  }

  async function sort(type,preserve,approved) {
    if (!Object.hasOwn(destination,type) && type !== 'All') throw Error('Select a media type.');
    const state = await inspect();
    const plan = categoryPlan(state,type,preserve);
    const signature = JSON.stringify(plan.pending.map(({row,type:category}) => [row.id,row.parentId,category]));
    if (!approved) return {count:plan.pending.length,skipped:plan.skipped,key:state.key,signature};
    if(state.key !== approved.key || signature !== approved.signature) throw Error('Project items changed. Preview again.');
    if (!plan.pending.length) return {moved:0};
    const bins = new Map();
    for (const category of new Set(plan.pending.map(row => row.type))) {
      const folder = await createBin(state,state.root,destination[category]);
      const folderId = id(folder);
      state.byId.set(folderId,{folder,parentId:rootId});
      bins.set(category,folderId);
    }
    const moves = plan.pending.map(({row,type:category}) => ({row,to:bins.get(category)}));
    const title = 'Sort ' + type;
    performMoves(state,title,moves);
    return {moved:record(state,title,moves.map(({row,to}) => ({id:row.id,from:row.parentId,to})))};
  }

  async function replay(direction, all, sortsOnly = false) {
    const state = await inspect();
    const stack = stateHistory(state.key);
    const source = direction === 'redo' ? stack.redo : stack.undo;
    const target = direction === 'redo' ? stack.undo : stack.redo;
    let finished = 0;
    while (source.length && (!sortsOnly || source[source.length - 1].title.startsWith('Sort '))) {
      const entry = source[source.length - 1];
      const current = finished ? await inspect() : state;
      if (current.key !== state.key) throw Error('The active project changed.');
      const moves = entry.moves.map(move => {
        const row = current.byId.get(move.id);
        const expected = direction === 'redo' ? move.from : move.to;
        if (!row || row.parentId !== expected) throw Error('A project item moved outside the Organizer. Refresh and undo in Premiere.');
        return {row,to:direction === 'redo' ? move.to : move.from};
      });
      performMoves(current,(direction === 'redo' ? 'Redo ' : 'Undo ') + entry.title,moves);
      target.push(source.pop());
      finished++;
      if (!all) break;
    }
    return finished;
  }

  async function usage(project) {
    const used = new Set();
    const nested = new Set();
    let incomplete = false;
    const sequences = await project.getSequences();
    const sequenceIds = new Set();
    for (const sequence of sequences) {
      try { sequenceIds.add(id(await sequence.getProjectItem())); }
      catch (_) { incomplete = true; }
    }
    for (const sequence of sequences) {
      try {
        const [video,audio] = await Promise.all([sequence.getVideoTrackCount(),sequence.getAudioTrackCount()]);
        for (const [count,kind] of [[video,'Video'],[audio,'Audio']]) {
          for (let index=0; index<count; index++) {
            const track = await sequence['get'+kind+'Track'](index);
            for (const trackItem of await track.getTrackItems(ppro.Constants.TrackItemType.CLIP,false)) {
              const projectItem = await trackItem.getProjectItem();
              if (!projectItem) {incomplete = true;continue;}
              const itemId = id(projectItem);
              used.add(itemId);
              if (kind === 'Video' && sequenceIds.has(itemId)) nested.add(itemId);
            }
          }
        }
      } catch (_) {incomplete = true;}
    }
    return {used,nested,incomplete};
  }

  async function sequences() {
    const state = await active();
    const scan = await usage(state.project);
    const rows = [];
    for (const sequence of await state.project.getSequences()) {
      const item = await sequence.getProjectItem();
      const itemId = id(item);
      const row = {id:itemId,name:sequence.name,
        kind:scan.nested.has(itemId) ? 'Nested' : scan.incomplete ? 'Unverified' : 'Main'};
      try {
        const [frame,timebase,end,v,a] = await Promise.all([
          sequence.getFrameSize(),sequence.getTimebase(),sequence.getEndTime(),
          sequence.getVideoTrackCount(),sequence.getAudioTrackCount()
        ]);
        Object.assign(row,{bin:asItem(item).getParentBin()?.name || 'Root',width:frame.width,height:frame.height,
          fps:254016000000 / Number(timebase),duration:end.seconds,video:v,audio:a});
      } catch (_) { row.detailsUnavailable = true; }
      rows.push(row);
    }
    return {key:state.key,rows,incomplete:scan.incomplete};
  }

  async function openSequence(sequenceId, key) {
    const state = await active();
    if(state.key !== key) throw Error('The active project changed. Refresh sequences.');
    for (const sequence of await state.project.getSequences()) {
      if (id(await sequence.getProjectItem()) !== sequenceId) continue;
      if (!await state.project.openSequence(sequence)) throw Error('Premiere could not open the sequence.');
      return;
    }
    throw Error('Sequence not found. Refresh the list.');
  }

  async function offlineMedia() {
    const {key,rows} = await inspect();
    return {key,rows:rows.filter(row => row.offline === true)
      .map(({id,name,path,file}) => ({id,name,path,file}))};
  }

  async function relinkOffline(selection,key,replacements) {
    const state = await inspect();
    if (state.key !== key) throw Error('The active project changed. Refresh Offline Media.');
    const rows = [...new Set(selection)].map(itemId => state.byId.get(itemId));
    if (!rows.length || rows.some(row => row?.offline !== true)) {
      throw Error('The offline selection changed. Refresh the list and select the items again.');
    }
    let linked = 0, unmatched = 0, failed = 0;
    for (const row of rows) {
      const replacement = replacements.get(row.id);
      if (!replacement) {
        unmatched++;
        continue;
      }
      if ((await active()).key !== key) break;
      try {
        const clip = ppro.ClipProjectItem.cast(row.item);
        if (await clip.isOffline() && await clip.canChangeMediaPath()) {
          await clip.changeMediaFilePath(replacement,false);
        }
        if (await clip.isOffline() === false) linked++;
        else failed++;
      } catch (_) { failed++; }
    }
    return {linked,unmatched,failed,skipped:rows.length-linked-unmatched-failed};
  }

  async function removeItems(selection,key,mode) {
    const state = await inspect();
    if (state.key !== key) throw Error('The active project changed. Refresh the list.');
    const rows = [...new Set(selection)].map(itemId => state.byId.get(itemId));
    if (!rows.length || rows.some(row => !row || !(
      mode === 'offline' && row.offline === true || mode === 'sequences' && row.type === 'Sequences'
    ))) throw Error('The selected items changed. Refresh the list and select them again.');
    const current = await active();
    if (current.key !== key) throw Error('The active project changed. Refresh the list.');
    commit(state.project,mode === 'offline' ? 'Remove Offline Media' : 'Remove Sequences',transaction => {
      for (const {parent,item} of rows) transaction.addAction(asFolder(parent).createRemoveItemAction(asItem(item)));
    });
    const remaining = await inspect();
    if (remaining.key !== key) throw Error('The active project changed before removal could be checked.');
    const removed = rows.filter(row => !remaining.byId.has(row.id)).length;
    return {removed,requested:rows.length};
  }

  async function exportSequences(selection,key,preset,folder) {
    const state = await active();
    if (state.key !== key) throw Error('The active project changed. Refresh sequences.');
    const byId = new Map();
    for (const sequence of await state.project.getSequences()) {
      byId.set(id(await sequence.getProjectItem()),sequence);
    }
    const chosen = [...new Set(selection)].map(itemId => byId.get(itemId));
    if (!chosen.length || chosen.some(sequence => !sequence)) throw Error('Refresh sequences and select them again.');
    const manager = ppro.EncoderManager.getManager();
    if (!manager.isAMEInstalled) throw Error('Adobe Media Encoder is required for batch export.');
    const jobs = [];
    for (const sequence of chosen) {
      const extension = (await ppro.EncoderManager.getExportFileExtension(sequence,preset.nativePath)).replace(/^\./,'');
      if (!/^[a-z0-9]+$/i.test(extension)) throw Error('Premiere could not read the export preset extension.');
      const name = sequence.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim().replace(/\.+$/,'').slice(0,120) || 'Sequence';
      jobs.push({sequence,fileName:(jobs.length+1)+' - '+name+'.'+extension});
    }
    if ((await active()).key !== key) throw Error('The active project changed. Refresh sequences.');
    const output = await folder.createFolder('Sequence Export '+new Date().toISOString().replace(/[:.]/g,'-'));
    const failed = [];
    for (const {sequence,fileName} of jobs) {
      try {
        const accepted = await manager.exportSequence(sequence,ppro.Constants.ExportType.QUEUE_TO_AME,
          output.nativePath+'/'+fileName,preset.nativePath,true);
        if (!accepted) failed.push(fileName);
      } catch (_) { failed.push(fileName); }
    }
    return {queued:jobs.length-failed.length,failed,folder:output.name};
  }

  async function health() {
    const state = await inspect();
    const scan = await usage(state.project);
    const fileGroups = new Map();
    const offline = [], unused = [];
    for (const row of state.rows) {
      if (row.offline === true) offline.push(row.name);
      if (!row.file) continue;
      if (!fileGroups.has(row.file)) fileGroups.set(row.file,[]);
      fileGroups.get(row.file).push(row.name);
      if (!scan.incomplete && !scan.used.has(row.id)) unused.push(row.name);
    }
    return {offline,unused,incomplete:scan.incomplete,total:state.rows.length,
      duplicates:[...fileGroups.values()].filter(group => group.length > 1)};
  }

  async function copyMedia(selection,target,key) {
    const state = await inspect();
    if (state.key !== key) throw Error('The active project changed. Refresh the browser.');
    const rows = selection.map(itemId => state.byId.get(itemId));
    if (!rows.length || rows.some(row => !row?.file || row.offline !== false || row.folder)) {
      throw Error('Copy as New Media needs online file-backed items.');
    }
    const targetBin = asDestination(state,target);
    if (!await state.project.importFiles(rows.map(row => row.file),true,asItem(targetBin),false)) {
      throw Error('Premiere could not import the selected source files.');
    }
  }

  async function importIntoBin(paths,target,key) {
    const files = [...new Set(paths)].filter(Boolean);
    if (!files.length) throw Error('Select files to import.');
    const state = await inspect();
    if (state.key !== key) throw Error('The active project changed. Reopen the import panel.');
    const bin = asDestination(state,target);
    const before = new Set((await bin.getItems()).map(id));
    if ((await active()).key !== key) throw Error('The active project changed. Reopen the import panel.');
    const accepted = await state.project.importFiles(files,true,asItem(bin),false);
    const added = (await bin.getItems()).filter(item => !before.has(id(item))).length;
    return {accepted,added};
  }

  async function numberSubBins(target,key) {
    const state = await inspect();
    if (state.key !== key) throw Error('The active project changed. Refresh Browse Bins.');
    if (target === rootId) throw Error('Open a parent bin before numbering its sub-bins.');
    const parent = asDestination(state,target);
    const serial = /^(\d+)\s*[-._)]\s*(.+)$/;
    const bins = (await parent.getItems()).filter(item => item.type === binType).map(item => {
      const match = item.name.match(serial);
      return {item,label:match ? match[2] : item.name,number:match ? Number(match[1]) : Infinity};
    });
    bins.sort((a,b) => (a.number - b.number) ||
      a.label.localeCompare(b.label,undefined,{numeric:true}) || id(a.item).localeCompare(id(b.item)));
    const width = Math.max(2,String(bins.length).length);
    const changes = bins.map(({item,label},index) => ({
      item,name:String(index+1).padStart(width,'0')+' - '+label
    })).filter(({item,name}) => item.name !== name);
    if (changes.length) {
      if ((await active()).key !== key) throw Error('The active project changed. Refresh Browse Bins.');
      commit(state.project,'Number sub-bins',transaction => {
        for (const {item,name} of changes) transaction.addAction(asFolder(item).createRenameBinAction(name));
      });
      const actual = new Map((await parent.getItems()).map(item => [id(item),item.name]));
      if (changes.some(({item,name}) => actual.get(id(item)) !== name)) {
        throw Error('Premiere did not confirm every rename. Refresh Browse Bins.');
      }
    }
    return {total:bins.length,renamed:changes.length};
  }

  async function addBin(name,target,key) {
    const state = await inspect();
    if (state.key !== key) throw Error('The active project changed. Refresh the browser.');
    return createBin(state,asDestination(state,target),name);
  }

  return {inspect,sequences,openSequence,offlineMedia,relinkOffline,removeItems,exportSequences,sort,move,replay,health,copyMedia,importIntoBin,addBin,numberSubBins,projectSelection,destinationBins,allDestinationBins,rootId};
}

module.exports = {createProjectTools,destination};
