'use strict';

const {entrypoints} = require('uxp');
const {ceremonies,createOrganizer} = require('./organizer.js');
const ppro = require('premierepro');
const organizer = createOrganizer(ppro);
const {createProjectTools} = require('./project-tools.js');
const {mountProjectTools} = require('./project-tools-ui.js');

function mount() {
  const library = document.getElementById('library');
  if (!library || library.children.length) return;
  const projectTools = createProjectTools(ppro);
  mountProjectTools(projectTools);
  const columns = {
    video:{count:document.getElementById('video-count'),boxes:[]},
    music:{count:document.getElementById('music-count'),boxes:[]}
  };
  const create = document.getElementById('create');
  const sort = document.getElementById('sort');
  const status = document.getElementById('status');
  const sortStatus = document.getElementById('sort-status');
  const review = document.getElementById('review');
  const dialog = document.getElementById('create-bin-dialog');
  const workspace = document.getElementById('organizer-workspace');
  const modes = document.getElementById('create-bin-modes');
  const wedding = document.getElementById('create-wedding-options');
  const manual = document.getElementById('create-manual-options');
  const names = document.getElementById('manual-bin-names');
  const type = document.getElementById('manual-bin-type');
  const order = document.getElementById('manual-bin-order');
  const manualVideo = document.getElementById('manual-create-video');
  const manualMusic = document.getElementById('manual-create-music');
  const position = document.getElementById('manual-bin-position');
  const weddingType = document.getElementById('wedding-bin-type');
  type.addEventListener('change', () => { order.hidden = type.value !== 'numbered'; });
  const dialogStatus = document.getElementById('create-bin-status');
  const back = document.getElementById('create-bin-back');
  const close = document.getElementById('create-bin-close');
  const confirmWedding = document.getElementById('create-wedding-confirm');
  const confirmManual = document.getElementById('create-manual-confirm');
  let busy = false;

  const programKey = 'custom-wedding-programs';
  const events = [...ceremonies];
  const addProgram = document.getElementById('add-program');
  const programFields = document.getElementById('add-program-fields');
  const programName = document.getElementById('program-name');
  const saveProgram = document.getElementById('save-program');
  const addProjectPrograms = document.getElementById('add-project-programs');
  const projectProgramPicker = document.getElementById('project-program-picker');
  const projectProgramList = document.getElementById('project-program-list');
  const saveProjectPrograms = document.getElementById('save-project-programs');
  const projectProgramSelection = new Set();

  function nameKey(name) {
    return name.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  }

  function customEvent(name) {
    return {name,bin:String(events.length + 1).padStart(2,'0') + ' - ' + name};
  }

  let libraryError = '';
  try {
    const saved = JSON.parse(localStorage.getItem(programKey) || '[]');
    if (!Array.isArray(saved)) throw Error();
    for (const name of saved) {
      if (typeof name === 'string' && nameKey(name) &&
          !events.some(event => nameKey(event.name) === nameKey(name))) {
        events.push(customEvent(name));
      }
    }
  } catch (_) {
    libraryError = 'Saved programs could not be read.';
    saveProgram.disabled = true;
  }

  function addCountOption(column,count) {
    const option = document.createElement('option');
    option.value = option.textContent = String(count);
    column.count.appendChild(option);
  }

  for (const column of Object.values(columns)) {
    for (let n = 0; n <= events.length; n++) addCountOption(column,n);
    column.count.value = String(ceremonies.length);
    column.count.addEventListener('change', () => {
      const count = Number(column.count.value);
      column.boxes.forEach((box,i) => { box.checked = i < count; });
    });
  }

  function appendProgramRow(event,checked) {
    const row = document.createElement('div');
    row.className = 'event';
    const text = document.createElement('span');
    text.className = 'event-name';
    text.textContent = event.name;
    row.appendChild(text);
    for (const [type,column] of Object.entries(columns)) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = checked;
      box.setAttribute('aria-label', event.name + ' ' + type);
      column.boxes.push(box);
      box.addEventListener('change', () => {
        column.count.value = String(column.boxes.filter(item => item.checked).length);
      });
      label.appendChild(box);
      row.appendChild(label);
    }
    library.appendChild(row);
  }

  events.forEach((event,index) => appendProgramRow(event,index < ceremonies.length));

  function showProgramFields(show) {
    programFields.hidden = !show;
    addProgram.setAttribute('aria-expanded',String(show));
    if (show) programName.focus();
  }

  addProgram.addEventListener('click', () => {
    if (busy) return;
    closeProjectPrograms();
    showProgramFields(programFields.hidden);
  });
  saveProgram.addEventListener('click', () => {
    if (busy || libraryError) return;
    const name = programName.value.normalize('NFC').trim().replace(/\s+/g,' ');
    if (!name || events.some(event => nameKey(event.name) === nameKey(name))) {
      dialogStatus.textContent = name ? 'This program already exists.' : 'Enter a program name.';
      programName.focus();
      return;
    }
    if (!savePrograms([name])) return;
    programName.value = '';
    showProgramFields(false);
    addProgram.focus();
  });

  function savePrograms(programNames) {
    const existing = new Set(events.map(event => nameKey(event.name)));
    const added = programNames.filter(name => !existing.has(nameKey(name)));
    if (!added.length) return false;
    const customNames = events.slice(ceremonies.length).map(item => item.name);
    try {
      localStorage.setItem(programKey,JSON.stringify([...customNames,...added]));
    } catch (_) {
      dialogStatus.textContent = 'Could not save the programs.';
      return false;
    }
    for (const name of added) {
      const event = customEvent(name);
      events.push(event);
      for (const column of Object.values(columns)) addCountOption(column,events.length);
      appendProgramRow(event,true);
    }
    for (const column of Object.values(columns)) {
      column.count.value = String(column.boxes.filter(box => box.checked).length);
    }
    library.scrollTop = library.scrollHeight;
    dialogStatus.textContent = 'Saved ' + added.length + ' to the Ceremony Library.';
    return true;
  }

  let projectProgramRead = 0;
  function closeProjectPrograms() {
    projectProgramRead++;
    projectProgramPicker.hidden = true;
    projectProgramSelection.clear();
    saveProjectPrograms.disabled = true;
  }

  addProjectPrograms.addEventListener('click', async () => {
    if (busy || libraryError) return;
    closeProjectPrograms();
    showProgramFields(false);
    const read = projectProgramRead;
    dialogStatus.textContent = 'Reading project bins…';
    try {
      const {rows} = await projectTools.inspect();
      if (read !== projectProgramRead || dialog.hidden || wedding.hidden || busy) return;
      const known = new Set(events.map(event => nameKey(event.name)));
      const groups = new Set(['video','music','overlays & effects','adjustment layers']);
      const candidates = new Map();
      for (const row of rows) {
        if (!row.folder) continue;
        const name = row.name.replace(/^\d+\s*-\s*/, '').trim();
        const key = nameKey(name);
        if (!key || known.has(key) || groups.has(key) || candidates.has(key)) continue;
        const words = key.replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();
        if (ceremonies.some(event => event.pattern.exec(words)?.[1] === words)) continue;
        candidates.set(key,name);
      }
      projectProgramList.textContent = '';
      for (const name of [...candidates.values()].sort((a,b) => a.localeCompare(b))) {
        const label = document.createElement('label');
        label.className = 'result';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) projectProgramSelection.add(name);
          else projectProgramSelection.delete(name);
          saveProjectPrograms.disabled = !projectProgramSelection.size;
        });
        label.appendChild(checkbox);
        const caption = document.createElement('span');
        caption.textContent = name;
        label.appendChild(caption);
        projectProgramList.appendChild(label);
      }
      projectProgramPicker.hidden = !candidates.size;
      dialogStatus.textContent = candidates.size ? 'Choose the bins to save as wedding programs.' : 'No new programs found in project bins.';
    } catch (error) {
      if (read === projectProgramRead) dialogStatus.textContent = String(error.message || error);
    }
  });
  saveProjectPrograms.addEventListener('click', () => {
    if (!busy && savePrograms([...projectProgramSelection])) closeProjectPrograms();
  });
  document.getElementById('cancel-project-programs').addEventListener('click',closeProjectPrograms);

  function selected(column) {
    return events.filter((_,i) => column.boxes[i].checked);
  }

  async function run(message, task) {
    if (busy) return;
    busy = create.disabled = sort.disabled = true;
    sortStatus.textContent = message;
    review.textContent = '';
    review.hidden = true;
    try {
      await task();
    } catch (error) {
      sortStatus.textContent = String(error.message || error);
    } finally {
      busy = create.disabled = sort.disabled = false;
    }
  }

  function showCreateMode(mode) {
    closeProjectPrograms();
    modes.hidden = !!mode;
    wedding.hidden = mode !== 'wedding';
    manual.hidden = mode !== 'manual';
    back.hidden = !mode;
    showProgramFields(false);
    dialogStatus.textContent = mode === 'wedding' ? libraryError : '';
    if (mode === 'manual') names.focus();
  }

  function closeCreateDialog() {
    closeProjectPrograms();
    dialog.hidden = true;
    workspace.hidden = false;
    create.focus();
  }

  async function createFromDialog(task) {
    if (busy) return;
    busy = confirmWedding.disabled = confirmManual.disabled = close.disabled = back.disabled = true;
    create.disabled = sort.disabled = true;
    dialogStatus.textContent = 'Creating Premiere bins…';
    try {
      status.textContent = await task();
      closeCreateDialog();
    } catch (error) {
      dialogStatus.textContent = String(error.message || error);
    } finally {
      busy = confirmWedding.disabled = confirmManual.disabled = close.disabled = back.disabled = false;
      create.disabled = sort.disabled = false;
      if (dialog.hidden) create.focus();
    }
  }

  create.addEventListener('click', () => {
    if (busy) return;
    showCreateMode('');
    workspace.hidden = true;
    dialog.hidden = false;
    document.getElementById('create-wedding-mode').focus();
  });
  document.getElementById('create-wedding-mode').addEventListener('click', () => showCreateMode('wedding'));
  document.getElementById('create-manual-mode').addEventListener('click', () => showCreateMode('manual'));
  for (const [buttonId,sourceType] of [
    ['create-music-from-video','video'],
    ['create-video-from-music','music']
  ]) {
    document.getElementById(buttonId).addEventListener('click', () => createFromDialog(async () => {
      const {created,existing,destinationName} = await organizer.mirrorMediaBins(sourceType);
      return destinationName+' · '+created+' bins created · '+existing+' already existed';
    }));
  }
  back.addEventListener('click', () => { if (!busy) showCreateMode(''); });
  close.addEventListener('click', () => { if (!busy) closeCreateDialog(); });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !busy) closeCreateDialog();
  });
  confirmWedding.addEventListener('click', () => createFromDialog(async () => {
    const video = weddingType.value === 'music' ? [] : selected(columns.video);
    const music = weddingType.value === 'video' ? [] : selected(columns.music);
    const result = await organizer.createWeddingBins(video,music);
    return result.created + ' new bins · ' + result.video + ' Video ceremonies · ' + result.music + ' Music ceremonies';
  }));
  confirmManual.addEventListener('click', () => createFromDialog(async () => {
    if (type.value === 'numbered') {
      const video = manualVideo.checked;
      const music = manualMusic.checked;
      if (!video && !music) throw Error('Select Video, Music, or both.');
      const mode = video && music ? 'paired' : video ? 'video' : 'music';
      const result = await organizer.insertPairedBins(names.value,String(position.value || '').trim(),mode);
      names.value = position.value = '';
      const label = {paired:'Video/Music bin pairs',video:'Video bins',music:'Music bins'}[mode];
      return result.pairs + ' ' + label + ' added from #' + result.position +
        ' · ' + result.renamed + ' existing bins renumbered';
    }
    const result = await organizer.createNamedBins(names.value,type.value === 'current');
    names.value = '';
    return result.created + ' new bins · ' + result.existing + ' already existed' +
      (result.duplicates ? ' · ' + result.duplicates + ' repeated names skipped' : '');
  }));

  sort.addEventListener('click', () => run('Scanning and sorting the active project…', async () => {
    const result = await organizer.autoSort();
    sortStatus.textContent = result.moved + ' items moved · ' + result.review.length + ' to review';
    for (const text of result.review) {
      const row = document.createElement('li');
      row.textContent = text;
      review.appendChild(row);
    }
    review.hidden = !result.review.length;
  }));
}

entrypoints.setup({panels:{weddingProjectOrganizer:{show:mount}}});
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',mount);
else mount();
