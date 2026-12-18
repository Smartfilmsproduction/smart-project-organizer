'use strict';

const ceremonies = [
  ['Engagement', 'engagement|ring ceremony|sagai|सगाई'],
  ['Haldi', 'haldi|haladi|हल्दी|हलदी'],
  ['Mehndi', 'mehndi|mehendi|mehandi|मेहंदी|मेहँदी'],
  ['Sangeet', 'sangeet|संगीत'],
  ['Nachhu', 'nachhu|nachu|नाचू|नाछू'],
  ['Nikasi', 'nikasi|nikaasi|baraat|barat|निकासी|बारात'],
  ['Dance', 'dance|डांस|डान्स'],
  ['Dwarchar', 'dwarchar|dwarachar|dwar char|द्वारचार'],
  ['Bride & Groom Entry', 'bride groom entry|bride and groom entry|couple entry|ब्राइड ग्रूम एंट्री'],
  ['Bride Entry', 'bride entry|bridal entry|ब्राइड एंट्री'],
  ['Groom Entry', 'groom entry|ग्रूम एंट्री'],
  ['Jaimala', 'jaimala|jaymala|varmala|var mala|जयमाला|वरमाला'],
  ['Chadhav', 'chadhav|chadhawa|चढ़ाव|चढ़ावा'],
  ['Vivah & Fere', 'vivah|phere|fere|phera|विवाह|फेरे'],
  ['Sindoor', 'sindoor|sindur|सिंदूर'],
  ['Kohbar', 'kohbar|kohvar|कोहबर|कोहवर'],
  ['Kaleva', 'kaleva|कलेवा'],
  ['Vidai', 'vidai|vidaai|bidai|bidaai|विदाई|बिदाई'],
  ['Vyavahar', 'vyavahar|vyavhaar|vyavhar|vyavahaar|व्यवहार']
].map(([name, aliases], index) => ({
  name,
  bin: String(index + 1).padStart(2, '0') + ' - ' + name,
  pattern: new RegExp('(?:^| )(' + aliases + ')(?: |$)')
}));

const audio = /\.(mp3|wav|aiff?|m4a|aac|flac|ogg|wma|opus)$/i;
const video = /\.(mp4|mov|m4v|mxf|avi|mts|m2ts|r3d|braw|crm|mkv|mpg|mpeg|webm|wmv)$/i;
const overlay = /(?:^| )(?:overlays?|light leaks?|particles?|film burns?|dust overlays?)(?: |$)|^(?:scw|acw) (?:auto |manual )?overlay/;
const adjustment = /^(?:(?:scw|acw) )?adjustment layers?(?: \d+)?$/;
const types = { video: 'Video', music: 'Music', overlays: 'Overlays & Effects', adjustment: 'Adjustment Layers' };

function words(value) {
  return String(value || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function ceremonyMatch(label) {
  const text = words(label);
  const hits = ceremonies.map(event => {
    const match = event.pattern.exec(text);
    if (!match) return null;
    const start = match.index + match[0].indexOf(match[1]);
    return {event,start,end:start + match[1].length};
  }).filter(Boolean);
  const matches = hits.filter(hit => !hits.some(other => other !== hit &&
    other.start <= hit.start && other.end >= hit.end &&
    other.end - other.start > hit.end - hit.start));
  return { event:matches.length === 1 ? matches[0].event : null, ambiguous:matches.length > 1 };
}

function inferCeremony(name, folders, path) {
  const parts = String(path).split(/[\\/]/);
  parts.pop();
  const labels = [...folders].reverse().concat(name, parts.reverse());
  for (const label of labels) {
    const match = ceremonyMatch(label);
    if (match.event || match.ambiguous) return match;
  }
  return { event:null, ambiguous:false };
}

function createOrganizer(ppro) {
  const binType = ppro.Constants.ProjectItemType.BIN;
  const folder = item => ppro.FolderItem.cast(item);
  const asProjectItem = item => typeof item.getId === 'function' ? item : ppro.ProjectItem.cast(item);
  const id = item => String(asProjectItem(item).getId());

  async function active() {
    const project = await ppro.Project.getActiveProject();
    if (!project) throw Error('Open a Premiere project first.');
    return { project, root: await project.getRootItem() };
  }

  function commit(project, name, write) {
    let result;
    project.lockedAccess(() => {
      result = project.executeTransaction(compound => write(compound), name);
    });
    if (!result) throw Error('Premiere could not complete: ' + name);
  }

  async function listBins(parent) {
    return (await parent.getItems()).filter(item => item.type === binType).map(folder);
  }

  function byName(bins, name) {
    const matches = bins.filter(item => item.name.toLowerCase() === name.toLowerCase());
    if (matches.length > 1) throw Error('Multiple bins named ' + name + '.');
    return matches[0];
  }

  async function ensure(project, parent, names) {
    let bins = await listBins(parent);
    const missing = names.filter(name => !byName(bins, name));
    if (missing.length) {
      commit(project, 'Create Organizer bins', actions => {
        for (const name of missing) actions.addAction(parent.createBinAction(name, false));
      });
      bins = await listBins(parent);
    }
    return {
      created:missing.length,
      bins:new Map(names.map(name => {
        const result = byName(bins, name);
        if (!result) throw Error('Could not verify bin: ' + name);
        return [name, result];
      }))
    };
  }

  function existingEvent(bins, event) {
    const matches = bins.filter(bin => event.pattern
      ? ceremonyMatch(bin.name).event === event
      : bin.name.replace(/^\d+\s*-\s*/, '').normalize('NFC').toLowerCase() === event.name.toLowerCase());
    if (matches.length > 1) throw Error('Multiple bins match ' + event.name + '.');
    return matches[0]?.name;
  }

  async function ensureEvents(project, parent, events) {
    const bins = await listBins(parent);
    const wanted = events.map(event => existingEvent(bins, event) || event.bin);
    const result = await ensure(project, parent, wanted);
    return {...result, byEvent:new Map(events.map((event, i) => [event, result.bins.get(wanted[i])]))};
  }

  async function createWeddingBins(videoEvents, musicEvents) {
    if (!videoEvents.length && !musicEvents.length) throw Error('Choose at least one ceremony.');
    const {project,root} = await active();
    const groups = [[types.video,videoEvents],[types.music,musicEvents]].filter(([,events]) => events.length);
    const parentNames = groups.length === 2 ? Object.values(types) : groups.map(([name]) => name);
    const parents = await ensure(project,root,parentNames);
    let created = parents.created;
    for (const [name,events] of groups) {
      created += (await ensureEvents(project,parents.bins.get(name),events)).created;
    }
    return {created,video:videoEvents.length,music:musicEvents.length};
  }

  async function mirrorMediaBins(sourceType) {
    if (sourceType !== 'video' && sourceType !== 'music') throw Error('Choose Video or Music.');
    const sourceName = types[sourceType];
    const destinationName = sourceType === 'video' ? types.music : types.video;
    const {project,root} = await active();
    const parents = await listBins(root);
    const source = byName(parents,sourceName);
    if (!source) throw Error('Create the '+sourceName+' parent bin first.');
    const names = (await listBins(source)).map(bin => bin.name);
    if (!names.length) throw Error('No sub-bins in '+sourceName+'.');
    if (new Set(names.map(name => name.toLowerCase())).size !== names.length) {
      throw Error('Resolve duplicate sub-bin names in '+sourceName+' first.');
    }
    const destination = byName(parents,destinationName) ||
      (await ensure(project,root,[destinationName])).bins.get(destinationName);
    const {created} = await ensure(project,destination,names);
    return {created,existing:names.length-created,destinationName};
  }

  async function createNamedBins(input,useInsertionBin = false) {
    const entries = String(input || '').split(/\r\n|\n|\r/).map(name => name.trim()).filter(Boolean);
    const unique = new Map();
    for (const name of entries) {
      const key = name.toLowerCase();
      if (!unique.has(key)) unique.set(key,name);
    }
    if (!unique.size) throw Error('Enter at least one bin name.');
    const {project,root} = await active();
    const insertion = useInsertionBin ? await project.getInsertionBin() : null;
    if (useInsertionBin && (!insertion || id(insertion) === id(root))) {
      throw Error('Open the destination bin in Premiere or use Create Bin Here in Browse Bins.');
    }
    const result = await ensure(project,insertion ? folder(insertion) : root,[...unique.values()]);
    return {created:result.created,existing:unique.size-result.created,duplicates:entries.length-unique.size};
  }

  async function insertPairedBins(input, placement, mode = 'paired') {
    const names = [...new Map(String(input || '').split(/\r\n|\n|\r/)
      .map(name => name.trim()).filter(Boolean).map(name => [name.toLowerCase(),name])).values()];
    if (!names.length) throw Error('Enter at least one bin name.');
    if (names.some(name => /^\d+\s*[-._)]\s*/.test(name)))
      throw Error('Enter names without a serial number. The Organizer adds it.');
    const {project,root} = await active();
    const parents = await listBins(root);
    const groupNames = mode === 'paired' ? [types.video,types.music] : [types[mode]];
    const groups = groupNames.map(name => ({name,bin:byName(parents,name)}));
    const serial = /^(\d+)\s*[-._)]\s*(.+)$/;
    let last = 0;
    for (const group of groups) {
      group.rows = group.bin ? await listBins(group.bin) : [];
      for (const row of group.rows) {
        const match = row.name.match(serial);
        if (match) last = Math.max(last,Number(match[1]));
        const label = (match ? match[2] : row.name).trim().toLowerCase();
        if (names.some(name => name.toLowerCase() === label))
          throw Error('A bin named ' + label + ' already exists in ' + group.name + '.');
      }
    }
    const position = placement === '' ? last+1 : Number(placement);
    if (!Number.isSafeInteger(position) || position < 1 || position > last+1)
      throw Error('Enter a serial position from 1 to ' + (last+1) + ', or leave it blank to append.');
    const formatted = (number, name) => String(number).padStart(2,'0') + ' - ' + name;
    const created = names.map((name,index) => formatted(position+index,name));
    for (const group of groups) {
      group.changes = group.rows.map(row => ({row,match:row.name.match(serial)}))
        .filter(({match}) => match && Number(match[1]) >= position)
        .sort((a,b) => Number(b.match[1])-Number(a.match[1]))
        .map(({row,match}) => ({row,name:formatted(Number(match[1])+names.length,match[2])}));
      const moving = new Set(group.changes.map(change => change.row));
      const finalNames = group.rows.filter(row => !moving.has(row)).map(row => row.name.toLowerCase())
        .concat(group.changes.map(change => change.name.toLowerCase()),created.map(name => name.toLowerCase()));
      if (new Set(finalNames).size !== finalNames.length)
        throw Error('Duplicate bin names in ' + group.name + '. Resolve them before inserting.');
    }
    const missing = groups.filter(group => !group.bin);
    if (missing.length) {
      const result = await ensure(project,root,missing.map(group => group.name));
      for (const group of missing) group.bin = result.bins.get(group.name);
    }
    commit(project,'Insert numbered '+groupNames.join(' and ')+' bins',actions => {
      for (const group of groups) {
        for (const change of group.changes) actions.addAction(change.row.createRenameBinAction(change.name));
        for (const name of created) actions.addAction(group.bin.createBinAction(name,false));
      }
    });
    for (const group of groups) {
      const bins = await listBins(group.bin);
      if ([...created,...group.changes.map(change => change.name)].some(name => !byName(bins,name)))
        throw Error('Premiere could not verify all bin changes in ' + group.name + '.');
    }
    return {pairs:names.length,position,renamed:groups.reduce((sum,group) => sum+group.changes.length,0)};
  }

  async function adjustments(project) {
    const ids = new Set();
    let incomplete = false;
    for (const sequence of await project.getSequences()) {
      try {
        const count = await sequence.getVideoTrackCount();
        for (let n=0; n<count; n++) {
          const track = await sequence.getVideoTrack(n);
          for (const item of await track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false)) {
            if (await item.isAdjustmentLayer()) ids.add(id(await item.getProjectItem()));
          }
        }
      } catch (_) { incomplete = true; }
    }
    return {ids,incomplete};
  }

  async function autoSort() {
    const {project,root} = await active();
    const layers = await adjustments(project);
    const candidates = [], review = [];
    async function scan(parent, ancestors) {
      for (const item of await parent.getItems()) {
        if (item.type === binType) {
          const child = folder(item);
          await scan(child, [...ancestors, child]);
          continue;
        }
        let clip;
        try { clip = ppro.ClipProjectItem.cast(item); }
        catch (_) { continue; }
        if (!clip || await clip.isSequence()) continue;
        const name = item.name;
        const itemId = id(item);
        const names = ancestors.map(bin => bin.name);
        let type, path = '';
        if (layers.ids.has(itemId)) {
          type = types.adjustment;
        } else {
          try { path = String(await clip.getMediaFilePath() || ''); }
          catch (_) {}
          const leaf = path.split(/[\\/]/).pop() || '';
          if (!path && adjustment.test(words(name))) type = types.adjustment;
          else if (video.test(path) && (overlay.test(words(name)) || overlay.test(words(leaf)) ||
            names.some(binName => overlay.test(words(binName))))) type = types.overlays;
          else if (audio.test(path)) type = types.music;
          else if (video.test(path)) type = types.video;
          else if (!path && /^(scw|acw) /.test(words(name))) {
            review.push(name + ' · generated item type could not be verified');
            continue;
          } else continue;
        }
        const mediaType = type === types.video || type === types.music;
        if (mediaType && /^(scw|acw) /.test(words(name))) {
          review.push(name + ' · generated media needs review');
          continue;
        }
        const match = mediaType ? inferCeremony(name, names, path) : {event:null, ambiguous:false};
        if (match.ambiguous && names.some(binName => binName === type)) {
          review.push(name + ' · multiple ceremony names');
          continue;
        }
        const destination = match.event?.bin || (mediaType ? 'Unassigned' : null);
        const isSorted = names[0] === type &&
          (!mediaType || (match.event ? ceremonyMatch(names[1]).event === match.event : names[1] === 'Unassigned'));
        if (!isSorted) candidates.push({item,parent,type,event:match.event,destination});
        if (mediaType && !match.event) review.push(name + (match.ambiguous ? ' · multiple ceremony names' : ' · ceremony not identified'));
      }
    }
    await scan(root, []);
    const parentNames = [...new Set(candidates.map(row => row.type))];
    const parents = await ensure(project, root, parentNames);
    const targets = new Map();
    for (const type of parentNames) {
      const parent = parents.bins.get(type);
      const rows = candidates.filter(row => row.type === type);
      const events = [...new Set(rows.map(row => row.event).filter(Boolean))];
      const eventBins = await ensureEvents(project, parent, events);
      const unassigned = rows.some(row => row.destination === 'Unassigned')
        ? (await ensure(project, parent, ['Unassigned'])).bins.get('Unassigned') : null;
      for (const row of rows) targets.set(row, row.event ? eventBins.byEvent.get(row.event) : row.destination ? unassigned : parent);
    }
    if (candidates.length) {
      commit(project, 'Auto Sort Wedding Project media', actions => {
        for (const row of candidates) {
          actions.addAction(row.parent.createMoveItemAction(row.item, targets.get(row)));
        }
      });
    }
    let moved = 0;
    for (const row of candidates) {
      if (id(asProjectItem(row.item).getParentBin()) === id(targets.get(row))) moved++;
      else review.push(row.item.name + ' · Premiere did not confirm the move');
    }
    if (layers.incomplete) review.push('Some sequences could not be checked for adjustment layers.');
    return {moved, review};
  }
  return {createWeddingBins, mirrorMediaBins, createNamedBins, insertPairedBins, autoSort};
}

module.exports = {ceremonies, createOrganizer, inferCeremony};
