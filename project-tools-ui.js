'use strict';

function mountProjectTools(tools) {
  const el = id => document.getElementById(id);
  const status = el('tool-status');
  let busy = false;
  let project = null;
  let sequenceData = null;
  let offlineData = null;
  const sequenceSelection = new Set();
  const offlineSelection = new Set();
  let current = tools.rootId;
  let grid = false;
  let clipboard = null;
  let approval = null;
  let activePage = 'wedding';
  const picker = el('ceremony-picker');
  let healthReport = null;
  const selected = new Set();
  const importPanel = el('bin-import-panel');
  const importSelection = new Set();
  let importTarget = null;
  let sourceTrail = [];
  let sourceEntries = [];
  const pageNames = ['wedding','sequences','browser','sort','health','offline'];

  function node(tag,text,parent) {
    const item = document.createElement(tag);
    item.textContent = text;
    parent.appendChild(item);
    return item;
  }

  function button(text,parent,handler) {
    const item = node('button',text,parent);
    item.type = 'button';
    item.addEventListener('click',handler);
  }

  async function run(message,work) {
    if (busy) return;
    busy = true;
    status.textContent = message;
    try { status.textContent = await work() || ''; }
    catch (error) { status.textContent = String(error.message || error); }
    finally { busy = false; }
  }

  function openPage(page) {
    if (busy) return;
    closeImport();
    activePage = page;
    picker.hidden = true;
    for (const name of pageNames) el('page-'+name).hidden = name !== page;
    const workspace = page === 'wedding' || page === 'browser' ? 'project' : page === 'sequences' ? 'sequences' : 'media';
    el('project-nav').hidden = workspace !== 'project';
    el('media-nav').hidden = workspace !== 'media';
    for (const control of document.querySelectorAll('[data-page]')) {
      const category = control.getAttribute('data-workspace');
      control.setAttribute('aria-pressed', String(category ? category === workspace : control.getAttribute('data-page') === page));
    }
    status.textContent = '';
    for (const mode of ['sequences','offline']) el(mode+'-confirm').hidden = true;
  }

  function updateListActions(mode,selection) {
    const remove = el(mode+'-remove');
    remove.disabled = !selection.size;
    remove.textContent = selection.size ? 'Remove Selected ('+selection.size+')' : 'Remove Selected';
    if (mode === 'sequences') el('sequences-export').disabled = !selection.size;
    if (mode === 'offline') {
      const total = offlineData?.rows.length || 0;
      const selectAll = el('offline-select-all');
      selectAll.disabled = !total;
      selectAll.textContent = total && selection.size === total ? 'Clear Selection' : 'Select All';
      el('offline-move').disabled = !selection.size;
      el('offline-link').disabled = !selection.size;
    }
    el(mode+'-confirm').hidden = true;
  }

  function listCheckbox(card,row,mode,selection) {
    const check = node('input','',card);
    check.type = 'checkbox';
    check.checked = selection.has(row.id);
    check.setAttribute('aria-label','Select '+row.name);
    check.addEventListener('change',() => {
      if (check.checked) selection.add(row.id);
      else selection.delete(row.id);
      updateListActions(mode,selection);
    });
  }

  async function loadOffline() {
    offlineSelection.clear();
    offlineData = null;
    updateListActions('offline',offlineSelection);
    const results = el('offline-results');
    results.textContent = '';
    offlineData = await tools.offlineMedia();
    for (const row of offlineData.rows) {
      const card = node('div','',results);
      card.className = 'result';
      listCheckbox(card,row,'offline',offlineSelection);
      node('strong',row.name,card);
      node('small',[row.path || 'Project Root',row.file].filter(Boolean).join(' · '),card);
    }
    updateListActions('offline',offlineSelection);
    if (!offlineData.rows.length) node('p','No offline media found.',results);
    return offlineData.rows.length+' offline items';
  }

  function refreshOffline() {
    return run('Searching for offline media…',loadOffline);
  }

  async function findOfflineReplacements(folder,rows) {
    const expected = new Map(rows.map(row => [row.id,row.file.split(/[\\/]/).pop()]));
    const wanted = new Set([...expected.values()].filter(Boolean));
    const matches = new Map();
    const folders = [folder];
    while (folders.length && wanted.size) {
      for (const entry of await folders.pop().getEntries()) {
        if (entry.isFolder) folders.push(entry);
        else if (entry.isFile && wanted.has(entry.name)) {
          matches.set(entry.name,matches.has(entry.name) ? null : entry.nativePath);
        }
      }
    }
    return new Map([...expected].map(([id,name]) => [id,matches.get(name)]));
  }

  function chooseOfflineLinks() {
    if (busy || !offlineData || !offlineSelection.size) return;
    const {key,rows} = offlineData;
    const chosen = rows.filter(row => offlineSelection.has(row.id));
    const box = el('offline-confirm');
    box.textContent = '';
    box.hidden = false;
    node('p',chosen.length === 1 ? 'Choose a replacement file for '+chosen[0].name+'.'
      : 'Choose a folder to match '+chosen.length+' offline items by their original file names.',box);
    button('Cancel',box,() => { box.hidden = true; });
    button(chosen.length === 1 ? 'Choose File' : 'Choose Folder',box,() =>
      run('Locating replacement media…',async () => {
        box.hidden = true;
        const fs = require('uxp').storage.localFileSystem;
        let replacements;
        if (chosen.length === 1) {
          const file = await fs.getFileForOpening();
          if (!file) return 'Link Media cancelled.';
          replacements = new Map([[chosen[0].id,file.nativePath]]);
        } else {
          const folder = await fs.getFolder();
          if (!folder) return 'Link Media cancelled.';
          replacements = await findOfflineReplacements(folder,chosen);
        }
        const result = await tools.relinkOffline(chosen.map(row => row.id),key,replacements);
        const message = result.linked+' of '+chosen.length+' linked.'
          +(result.unmatched ? ' '+result.unmatched+' had no unique filename match.' : '')
          +(result.failed ? ' '+result.failed+' could not be linked.' : '')
          +(result.skipped ? ' '+result.skipped+' skipped because the active project changed.' : '');
        try { await loadOffline(); }
        catch (error) { return message+' Refresh failed. '+error.message; }
        return message;
      }));
  }

  function confirmRemoval(mode,data,selection,refresh) {
    if (busy || !data || !selection.size) return;
    const ids = [...selection];
    const box = el(mode+'-confirm');
    box.textContent = '';
    box.hidden = false;
    if (mode === 'offline') {
      node('p','Remove '+ids.length+' selected offline media item'+(ids.length === 1 ? '' : 's')+
        ' from the Premiere project?',box);
    } else {
      node('p','Remove these '+ids.length+' items from the Premiere project?',box);
      const list = node('ul','',box);
      for (const row of data.rows.filter(row => selection.has(row.id))) node('li',row.name,list);
    }
    button('Cancel',box,() => { box.hidden = true; });
    button('Confirm Removal',box,() => run('Removing selected items…',async () => {
      box.hidden = true;
      const result = await tools.removeItems(ids,data.key,mode);
      const message = 'Removed '+result.removed+' of '+result.requested+' selected items.';
      try { await refresh(); }
      catch (error) { return message+' Refresh failed. '+error.message; }
      return message;
    }));
  }

  function renderSequences() {
    if (!sequenceData) return;
    const results = el('sequence-results');
    results.textContent = '';
    const query = el('sequence-search').value.toLowerCase().trim();
    const filter = el('sequence-filter').value || 'All';
    for (const row of sequenceData.rows.filter(row => {
      const ratio = row.width / row.height;
      return row.name.toLowerCase().includes(query) && (filter === 'All' || row.kind === filter ||
        (filter === '9×16' && Math.abs(ratio-9/16) < .01) ||
        (filter === '1×1' && Math.abs(ratio-1) < .01));
    }).sort((a,b) => a.name.localeCompare(b.name,undefined,{numeric:true}))) {
      const card = node('div','',results);
      card.className = 'result';
      listCheckbox(card,row,'sequences',sequenceSelection);
      node('strong',row.name,card);
      const info = row.detailsUnavailable ? [row.kind,'Sequence details unavailable'] : [row.kind,row.width+'×'+row.height,Number.isFinite(row.fps) ? row.fps.toFixed(2)+' fps' : '',
        Number.isFinite(row.duration) ? row.duration.toFixed(2)+' s' : '',row.video+' V / '+row.audio+' A',row.bin];
      node('small',info.filter(Boolean).join(' · '),card);
      button('Open Timeline',card,() => run('Opening sequence…',async () => {
        await tools.openSequence(row.id,sequenceData.key);
        return 'Opened ' + row.name + '.';
      }));
      button('Find in Bins',card,() => {
        openPage('browser');
        run('Finding sequence…',async () => {
          await refreshBins();
          if (project.key !== sequenceData.key) throw Error('Refresh sequences for the active project.');
          const item = project.byId.get(row.id);
          if (!item) throw Error('Sequence was not found.');
          current = item.parentId;
          selected.clear();
          selected.add(item.id);
          el('bin-search').value = '';
          el('bin-filter').value = 'All';
          renderBins();
          return 'Selected in Organizer: ' + item.name;
        });
      });
    }
    if (!results.children.length) node('p','No matching sequences.',results);
  }

  async function loadSequences() {
    sequenceSelection.clear();
    updateListActions('sequences',sequenceSelection);
    sequenceData = null;
    el('sequence-results').textContent = '';
    sequenceData = await tools.sequences();
    renderSequences();
    return sequenceData.rows.length+' sequences'+
      (sequenceData.incomplete ? ' · Some nesting could not be verified.' : '');
  }

  function refreshSequences() {
    return run('Reading sequences…',loadSequences);
  }

  function visibleBins() {
    if (!project) return [];
    const filter = el('bin-filter').value || 'All';
    const query = el('bin-search').value.toLowerCase().trim();
    const recursive = el('bin-recursive').checked;
    return project.rows.filter(row => {
      if (row.parentId !== current) {
        if (!recursive) return false;
        let parent = row.parentId;
        while (parent !== current && parent !== tools.rootId) parent = project.byId.get(parent)?.parentId || tools.rootId;
        if (parent !== current) return false;
      }
      return (filter === 'All' || row.type === filter || (filter === 'Media' && !row.folder && row.type !== 'Sequences')) &&
        row.name.toLowerCase().includes(query);
    });
  }

  function renderBins() {
    if (!project) return;
    const folder = project.byId.get(current);
    el('bin-location').textContent = folder ? [folder.path,folder.name].filter(Boolean).join(' / ') : 'Project Root';
    const results = el('bin-results');
    results.className = grid ? 'results grid' : 'results';
    results.textContent = '';
    for (const row of visibleBins()) {
      const card = node('div','',results);
      card.className = 'result';
      const check = node('input','',card);
      check.type = 'checkbox';
      check.checked = selected.has(row.id);
      check.setAttribute('aria-label','Select '+row.name);
      check.addEventListener('change',() => check.checked ? selected.add(row.id) : selected.delete(row.id));
      if (row.folder) button(row.name,card,() => { current=row.id;selected.clear();renderBins(); });
      else node('strong',row.name,card);
      node('small',[row.type,row.path].filter(Boolean).join(' · '),card);
    }
    if (!results.children.length) node('p','No matching items.',results);
  }

  async function refreshBins() {
    const next = await tools.inspect();
    if (project?.key !== next.key) {
      if (clipboard && clipboard.key !== next.key) clipboard=null;
      current=tools.rootId;selected.clear();
    }
    project = next;
    if (!project.byId.has(current)) current = tools.rootId;
    for (const id of selected) if (!project.byId.has(id)) selected.delete(id);
    const dest = el('bin-destination');
    const previous = dest.value;
    dest.textContent = '';
    node('option','Project Root',dest).value = tools.rootId;
    for (const row of project.rows.filter(row => row.folder)) {
      node('option',[row.path,row.name].filter(Boolean).join(' / '),dest).value = row.id;
    }
    dest.value = project.byId.has(previous) ? previous : tools.rootId;
    renderBins();
  }

  function closeImport() {
    importPanel.hidden = true;
    el('bin-results').hidden = false;
    importTarget = null;
    importSelection.clear();
    sourceTrail = [];
    sourceEntries = [];
  }

  function updateImportActions() {
    const count = importSelection.size;
    el('bin-import-submit').textContent = count ? 'Import Selected ('+count+')' : 'Import Selected';
    el('bin-import-submit').disabled = !count;
    el('bin-import-clear').disabled = !count;
  }

  function renderImportSource() {
    const folders = el('bin-import-folders');
    const files = el('bin-import-files');
    folders.textContent = files.textContent = '';
    el('bin-import-path').textContent = sourceTrail.map(folder => folder.name).join(' / ');
    el('bin-import-up').disabled = sourceTrail.length < 2;
    for (const entry of sourceEntries) {
      if (entry.isFolder) {
        button(entry.name,folders,() => run('Reading source folder…',() =>
          loadImportSource([...sourceTrail,entry])));
      } else if (entry.isFile) {
        const label = node('label','',files);
        label.className = 'result';
        const check = node('input','',label);
        check.type = 'checkbox';
        check.checked = importSelection.has(entry.nativePath);
        check.setAttribute('aria-label','Select '+entry.name);
        check.addEventListener('change',() => {
          if (busy) {
            check.checked = importSelection.has(entry.nativePath);
            return;
          }
          if (check.checked) importSelection.add(entry.nativePath);
          else importSelection.delete(entry.nativePath);
          updateImportActions();
        });
        node('span',entry.name,label);
      }
    }
    if (!folders.children.length) node('p','No subfolders.',folders);
    if (!files.children.length) node('p',sourceTrail.length ? 'No files in this folder.' : 'Choose a source folder.',files);
    updateImportActions();
  }

  async function loadImportSource(trail) {
    const entries = await trail[trail.length-1].getEntries();
    sourceEntries = entries.sort((a,b) => a.name.localeCompare(b.name,undefined,{numeric:true}));
    sourceTrail = trail;
    renderImportSource();
  }

  function bind(id,action,event='click') { el(id).addEventListener(event,action); }
  for (const control of document.querySelectorAll('[data-page]')) {
    control.addEventListener('click',() => {
      if (busy) return;
      const page = control.getAttribute('data-page');
      openPage(page);
      if (page === 'sequences') {
        el('sequence-search').value = '';
        el('sequence-filter').value = 'All';
        refreshSequences();
      }
      if (page === 'offline') refreshOffline();
      if (page === 'browser') run('Reading project bins…',refreshBins);
    });
  }
  function bindDisclosure(buttonId, contentId) {
    bind(buttonId, () => {
      const content = el(contentId);
      content.hidden = !content.hidden;
      el(buttonId).setAttribute('aria-expanded', String(!content.hidden));
    });
  }
  bindDisclosure('wedding-clipboard-toggle','wedding-clipboard');
  bindDisclosure('browser-actions-toggle','browser-actions');

  bind('sequence-refresh',refreshSequences);
  bind('offline-refresh',refreshOffline);
  bind('offline-link',chooseOfflineLinks);
  bind('offline-select-all',() => {
    if (busy || !offlineData?.rows.length) return;
    const chooseAll = offlineSelection.size !== offlineData.rows.length;
    offlineSelection.clear();
    if (chooseAll) for (const row of offlineData.rows) offlineSelection.add(row.id);
    for (const check of el('offline-results').querySelectorAll('input[type="checkbox"]')) {
      check.checked = chooseAll;
    }
    updateListActions('offline',offlineSelection);
  });
  bind('offline-move',() => {
    if (!offlineData || !offlineSelection.size) return;
    el('offline-confirm').hidden = true;
    showDestinations(() => ({ids:[...offlineSelection],key:offlineData.key}),'offline-move');
  });
  bind('offline-remove',() => confirmRemoval('offline',offlineData,offlineSelection,loadOffline));
  bind('sequences-remove',() => confirmRemoval('sequences',sequenceData,sequenceSelection,loadSequences));
  bind('sequences-export',() => run('Preparing sequence export…',async () => {
    if (!sequenceData || !sequenceSelection.size) return 'Select sequences first.';
    const ids = [...sequenceSelection];
    const key = sequenceData.key;
    const fs = require('uxp').storage.localFileSystem;
    const preset = await fs.getFileForOpening({types:['epr']});
    if (!preset) return 'Export cancelled.';
    const folder = await fs.getFolder();
    if (!folder) return 'Export cancelled.';
    const {queued,failed,folder:output} = await tools.exportSequences(ids,key,preset,folder);
    return queued+' sequences queued in Adobe Media Encoder. Output folder: '+output+
      (failed.length ? '. Could not queue: '+failed.join(', ') : '');
  }));
  bind('sequence-search',renderSequences,'input');
  bind('sequence-filter',renderSequences,'change');
  bind('bin-refresh',() => run('Refreshing bins…',refreshBins));
  bind('bin-root',() => {if (busy) return; closeImport(); current=tools.rootId;selected.clear();renderBins();});
  bind('bin-up',() => {if (busy) return; closeImport(); current=project?.byId.get(current)?.parentId || tools.rootId;selected.clear();renderBins();});
  bind('bin-layout',() => {grid=!grid;el('bin-layout').textContent=grid?'List':'Grid';renderBins();});
  bind('bin-search',renderBins,'input');
  bind('bin-filter',renderBins,'change');
  bind('bin-recursive',renderBins,'change');
  bind('bin-all',() => {for (const row of visibleBins()) selected.add(row.id);renderBins();});
  bind('bin-clear',() => {selected.clear();renderBins();});
  bind('bin-import-open',() => {
    if (busy || !project) return;
    closeImport();
    const bin = project.byId.get(current);
    const path = bin ? [bin.path,bin.name].filter(Boolean).join(' / ') : 'Project Root';
    importTarget = {id:current,key:project.key,path};
    el('bin-import-target').textContent = 'Import into '+path;
    el('bin-results').hidden = true;
    importPanel.hidden = false;
    renderImportSource();
  });
  bind('bin-import-source',() => run('Choosing source folder…',async () => {
    const folder = await require('uxp').storage.localFileSystem.getFolder();
    if (folder) await loadImportSource([folder]);
  }));
  bind('bin-import-up',() => run('Reading parent folder…',() => loadImportSource(sourceTrail.slice(0,-1))));
  bind('bin-import-clear',() => {
    if (busy) return;
    importSelection.clear();
    renderImportSource();
  });
  bind('bin-import-close',() => { if (!busy) closeImport(); });
  bind('bin-import-submit',() => run('Importing selected files…',async () => {
    if (!importTarget || !importSelection.size) return;
    const target = importTarget;
    const count = importSelection.size;
    const {accepted,added} = await tools.importIntoBin([...importSelection],target.id,target.key);
    const message = added+' new project items in '+target.path+' from '+count+' selected files.'+
      (accepted ? '' : ' Premiere reported an import error.');
    closeImport();
    try { await refreshBins(); }
    catch (error) { return message+' Refresh failed. '+error.message; }
    return message;
  }));
  bind('bin-number-children',() => run('Numbering sub-bins…',async () => {
    if (!project) throw Error('Refresh the project first.');
    const {total,renamed} = await tools.numberSubBins(current,project.key);
    await refreshBins();
    return total ? renamed+' of '+total+' sub-bins renamed.' : 'No sub-bins to number.';
  }));
  bind('bin-create',() => run('Creating bin…',async () => {
    if (!project) throw Error('Refresh the project first.');
    await tools.addBin(el('bin-name').value,current,project.key);
    el('bin-name').value = '';
    await refreshBins();
    return 'Bin ready.';
  }));
  async function source(useOrganizerSelection) {
    const selection = useOrganizerSelection && selected.size && project
      ? {ids:[...selected],key:project.key}
      : await tools.projectSelection();
    if (!selection.ids.length) throw Error('Select one or more clips in the Premiere Project panel.');
    return selection;
  }

  function showDestinations(selection, operation) {
    const moving = operation !== 'copy';
    return run('Reading project bins…',async () => {
      const chosen = await selection();
      const page = activePage;
      const results = el('ceremony-picker-results');
      el('ceremony-picker-count').textContent = chosen.ids.length + ' selected';
      function apply(target,label) {
        return run('Updating '+label+'…',async () => {
          const count = moving ? await tools.move(chosen.ids,target,false,chosen.key,operation === 'offline-move')
            : await tools.copyMedia(chosen.ids,target,chosen.key);
          if (operation === 'cut') clipboard = null;
          selected.clear();
          picker.hidden = true;
          el('page-'+page).hidden = false;
          if (operation === 'offline-move') {
            try { await loadOffline(); }
            catch (error) { return count+' items moved to '+label+'. Refresh failed. '+error.message; }
          }
          if (page === 'browser') {
            await refreshBins();
            current = target;
            if (moving) chosen.ids.forEach(id => { if (project.byId.get(id)?.parentId === target) selected.add(id); });
            el('bin-search').value = '';
            el('bin-filter').value = 'All';
            renderBins();
          }
          return moving ? count+' items moved to '+label+'.' : 'Media imported into '+label+'.';
        });
      }

      const search = el('destination-search');
      async function showAll() {
        const bins = await tools.allDestinationBins(chosen.key);
        search.hidden = false;
        el('destination-path').textContent = '';
        function render() {
          const query = search.value.trim().normalize('NFC').toLowerCase();
          results.textContent = '';
          if (!query) button('Project Root',results,() => apply(tools.rootId,'Project Root'));
          for (const bin of bins) {
            if (bin.path.normalize('NFC').toLowerCase().includes(query))
              button(bin.path,results,() => apply(bin.id,bin.path));
          }
          if (!results.children.length) node('p','No matching bins.',results);
        }
        search.oninput = render;
        render();
      }

      async function load(trail) {
        const data = await tools.destinationBins(chosen.key,trail);
        const label = data.path.join(' / ');
        search.hidden = true;
        el('destination-path').textContent = label;
        results.textContent = '';
        const target = trail[trail.length-1] || tools.rootId;
        button(moving ? 'Move Here' : 'Paste Here',results,() => apply(target,label));
        if (trail.length) button('Back to '+data.path[data.path.length-2],results,() =>
          run('Reading project bins…',() => load(trail.slice(0,-1))));
        for (const bin of data.bins) button(bin.name+' ›',results,() =>
          run('Reading '+bin.name+'…',() => load([...trail,bin.id])));
      }

      el('destination-all').onclick = () => run('Reading all bins…',showAll);
      el('destination-browse').onclick = () => run('Reading project bins…',() => load([]));
      search.value = '';
      await showAll();
      el('page-'+page).hidden = true;
      picker.hidden = false;
    });
  }

  function setClipboard(mode,useOrganizerSelection) {
    return run('Reading selected items…',async () => {
      const chosen = await source(useOrganizerSelection);
      clipboard = {...chosen,mode};
      return chosen.ids.length+' items ready. Choose Paste To.';
    });
  }

  function paste() {
    if (busy) return;
    if (!clipboard) {status.textContent='Select items and use Cut or Copy first.';return;}
    showDestinations(() => clipboard,clipboard.mode);
  }

  bind('ceremony-picker-cancel',() => openPage(activePage));
  bind('wedding-move',() => showDestinations(() => source(false),'move'));
  bind('bin-move',() => showDestinations(() => source(true),'move'));
  bind('wedding-cut',() => setClipboard('cut',false));
  bind('wedding-copy',() => setClipboard('copy',false));
  bind('bin-cut',() => setClipboard('cut',true));
  bind('bin-copy',() => setClipboard('copy',true));
  bind('wedding-paste',paste);
  bind('bin-paste',paste);
  bind('bin-merge',() => run('Moving bin contents…',async () => {
    const chosen = await source(true);
    const count = await tools.move(chosen.ids,el('bin-destination').value,true,chosen.key);
    selected.clear();
    await refreshBins();
    return count+' items moved.';
  }));
  function replay(direction,all,sortOnly) {
    return run('Updating Organizer history…',async () => {
      const changed = await tools.replay(direction,all,sortOnly);
      if (!sortOnly) await refreshBins();
      return changed + ' Organizer operations ' + (direction === 'redo' ? 'redone.' : 'undone.');
    });
  }
  bind('bin-undo',() => replay('undo',false,false));
  bind('bin-redo',() => replay('redo',false,false));
  bind('bin-revert',() => replay('undo',true,false));

  function resetApproval() {approval=null;el('sort-apply').disabled=true;}
  bind('sort-category',resetApproval,'change');
  bind('sort-preserve',resetApproval,'change');
  bind('sort-preview',() => run('Checking sort candidates…',async () => {
    resetApproval();
    const type = el('sort-category').value || 'All',preserve = el('sort-preserve').checked;
    const result = await tools.sort(type,preserve);
    approval = {...result,type,preserve};
    el('sort-apply').disabled = !result.count;
    return result.count + ' items ready to sort. Existing managed bins are preserved.';
  }));
  bind('sort-apply',() => run('Applying the category sort…',async () => {
    if (!approval) throw Error('Preview the sort first.');
    const plan = approval;
    resetApproval();
    const result = await tools.sort(plan.type,plan.preserve,plan);
    return result.moved + ' items sorted.';
  }));
  bind('sort-undo',() => {resetApproval();replay('undo',false,true);});
  bind('sort-undo-all',() => {resetApproval();replay('undo',true,true);});

  bind('health-scan',() => run('Scanning duplicates, offline and unused media…',async () => {
    healthReport = null;
    el('health-save').disabled = true;
    const result = await tools.health();
    healthReport = result;
    el('health-save').disabled = false;
    const view = el('health-results');
    view.textContent = '';
    const offlineSummary = node('div','',view);
    node('h2','Offline files ('+result.offline.length+')',offlineSummary);
    button('Open Offline',offlineSummary,() => {
      if (busy) return;
      openPage('offline');
      refreshOffline();
    });
    for (const [title,rows] of [['Duplicate source links',result.duplicates.map(group => group.join(' · '))],
      ['Unused media',result.unused]]) {
      node('h2',title+' ('+rows.length+')',view);
      const list = node('ul','',view);
      for (const text of rows) node('li',text,list);
    }
    return result.total + ' project items scanned.' + (result.incomplete ? ' Unused media could not be verified.' : '');
  }));
  bind('health-save',() => run('Saving project health report…',async () => {
    if (!healthReport) throw Error('Scan the project first.');
    const fs = require('uxp').storage.localFileSystem;
    const file = await fs.getFileForSaving('wedding-project-health.json',{types:['json']});
    if (!file) return 'Save cancelled.';
    await file.write(JSON.stringify(healthReport,null,2));
    return 'Project health report saved.';
  }));
}

module.exports = {mountProjectTools};
