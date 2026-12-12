import { ParsedContentItem, TreeFolderNode } from '../types/study';

export function formatLectureDate(iso?: string): string {
  if (!iso) return 'Recorded Class';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Recorded Class';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDuration(startIso?: string, endIso?: string): string {
  if (!startIso || !endIso) return '';
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return '';
  const totalMinutes = Math.round((end - start) / 60000);
  if (totalMinutes <= 0) return '';
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

export function formatClassSchedule(iso?: string): {
  dateTimeLabel: string;
  timeOnly: string;
  countdown: string;
} {
  if (!iso) {
    return { dateTimeLabel: 'Time TBA', timeOnly: 'TBA', countdown: '' };
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return { dateTimeLabel: 'Time TBA', timeOnly: 'TBA', countdown: '' };
  }

  const timeOnly = d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });

  const now = new Date();
  const fmtDay = (dt: Date) =>
    dt.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const targetDay = fmtDay(d);
  const todayDay = fmtDay(now);
  const tomorrow = new Date(now.getTime() + 86400 * 1000);
  const tomorrowDay = fmtDay(tomorrow);

  let dayLabel = d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
  if (targetDay === todayDay) dayLabel = 'Today';
  else if (targetDay === tomorrowDay) dayLabel = 'Tomorrow';

  const diffMs = d.getTime() - Date.now();
  let countdown = '';
  if (diffMs > 0) {
    const totalMins = Math.round(diffMs / 60000);
    if (totalMins < 60) {
      countdown = `Starts in ${totalMins}m`;
    } else if (totalMins < 24 * 60) {
      const h = Math.floor(totalMins / 60);
      const m = totalMins % 60;
      countdown = m > 0 ? `Starts in ${h}h ${m}m` : `Starts in ${h}h`;
    } else {
      const days = Math.floor(totalMins / (24 * 60));
      const h = Math.floor((totalMins % (24 * 60)) / 60);
      countdown = h > 0 ? `In ${days}d ${h}h` : `In ${days}d`;
    }
  } else if (diffMs > -2 * 3600 * 1000) {
    countdown = 'Starting Soon';
  }

  return {
    dateTimeLabel: `${dayLabel} · ${timeOnly}`,
    timeOnly,
    countdown,
  };
}

function normalizeContentEntry(rawItem: any): ParsedContentItem | null {
  if (!rawItem || typeof rawItem !== 'object') return null;
  const source =
    rawItem.refId && typeof rawItem.refId === 'object'
      ? rawItem.refId
      : rawItem.source && typeof rawItem.source === 'object'
        ? rawItem.source
        : rawItem;
  const id = String(source._id || source.id || rawItem._id || rawItem.id || Math.random());
  const title = String(source.title || source.name || rawItem.title || 'Untitled').trim();

  const pdfUrl =
    source.pdf?.url ||
    source.pdfUrl ||
    source.pdf_link ||
    source.notesUrl ||
    source.fileUrl ||
    source.attachmentUrl ||
    rawItem.pdf?.url ||
    rawItem.pdfUrl ||
    rawItem.pdf_link ||
    rawItem.notesUrl ||
    '';

  const assetId =
    source.tpAssetId ||
    source.liveAssetId ||
    source.video?.assetId ||
    source.assetId ||
    rawItem.tpAssetId ||
    rawItem.liveAssetId ||
    rawItem.video?.assetId ||
    rawItem.assetId ||
    '';

  const rawYtId = String(source.youtubeId || rawItem.youtubeId || '').trim();
  const hlsUrl =
    source.hlsUrl ||
    rawItem.hlsUrl ||
    source.playbackUrl ||
    rawItem.playbackUrl ||
    source.liveUrl ||
    rawItem.liveUrl ||
    source.streamUrl ||
    rawItem.streamUrl ||
    source.m3u8Url ||
    rawItem.m3u8Url ||
    source.videoUrl ||
    rawItem.videoUrl ||
    source.video?.url ||
    rawItem.video?.url ||
    source.youtubeUrl ||
    rawItem.youtubeUrl ||
    source.embedUrl ||
    rawItem.embedUrl ||
    (rawYtId ? `https://www.youtube.com/watch?v=${rawYtId}` : '') ||
    '';

  const isPdf =
    source.type === 'pdf' ||
    rawItem.type === 'pdf' ||
    (!!pdfUrl && !assetId && !hlsUrl);

  if (isPdf && pdfUrl) {
    return {
      id,
      title,
      type: 'pdf',
      pdfUrl,
      fileName: source.pdf?.fileName || rawItem.pdf?.fileName || `${title}.pdf`,
      createdAt: source.createdAt || rawItem.createdAt,
      sequence: rawItem.sequence ?? source.sequence ?? 0,
      raw: rawItem,
    };
  }

  const stLower = String(source.status || '').toLowerCase();
  const tpUpper = String(source.tpStatus || '').toUpperCase();
  const typeLower = String(source.type || rawItem.type || '').toLowerCase();

  if (
    assetId ||
    hlsUrl ||
    typeLower === 'video' ||
    typeLower === 'stream' ||
    typeLower === 'live' ||
    stLower === 'live' ||
    stLower === 'scheduled' ||
    stLower === 'upcoming' ||
    tpUpper === 'STREAMING' ||
    tpUpper === 'NOT_STARTED' ||
    source.isLive === true ||
    rawItem.isLive === true
  ) {
    const isLive =
      tpUpper === 'STREAMING' ||
      stLower === 'live' ||
      source.isLive === true ||
      rawItem.isLive === true ||
      false;

    const thumbUrl = source.bannerUrl || source.thumbnail || rawItem.bannerUrl || rawItem.thumbnail || '';
    const dur = formatDuration(source.actualStartTime || source.startTime, source.endTime);

    return {
      id,
      streamId: String(source._id || source.id || rawItem._id || ''),
      title,
      type: typeLower === 'stream' || typeLower === 'live' || isLive ? 'stream' : 'video',
      assetId: assetId || undefined,
      hlsUrl: hlsUrl || undefined,
      pdfUrl: pdfUrl || undefined,
      thumbnailUrl: thumbUrl || undefined,
      description: source.description || rawItem.description || '',
      createdAt:
        source.startTime ||
        source.scheduledAt ||
        source.scheduledTime ||
        source.scheduledStart ||
        source.createdAt ||
        rawItem.createdAt,
      durationText: dur || undefined,
      isLive,
      isStream:
        typeLower === 'stream' ||
        typeLower === 'live' ||
        isLive ||
        stLower === 'scheduled' ||
        stLower === 'upcoming' ||
        tpUpper === 'NOT_STARTED',
      status: source.status || source.tpStatus,
      sequence: rawItem.sequence ?? source.sequence ?? 0,
      raw: rawItem,
    };
  }

  return null;
}

export function parseFolderContentBuckets(rawNode: any): {
  videos: ParsedContentItem[];
  pdfs: ParsedContentItem[];
} {
  const seenKeys = new Map<string, ParsedContentItem>();
  const videos: ParsedContentItem[] = [];
  const pdfs: ParsedContentItem[] = [];

  if (!rawNode || typeof rawNode !== 'object') {
    return { videos, pdfs };
  }

  const buckets = [
    ...(Array.isArray(rawNode.lessons) ? rawNode.lessons : []),
    ...(Array.isArray(rawNode.streams) ? rawNode.streams : []),
    ...(Array.isArray(rawNode.contents) ? rawNode.contents : []),
    ...(Array.isArray(rawNode.videos) ? rawNode.videos : []),
    ...(Array.isArray(rawNode.notes) ? rawNode.notes : []),
  ];

  for (const entry of buckets) {
    const parsed = normalizeContentEntry(entry);
    if (!parsed) continue;

    const kind = parsed.type === 'pdf' ? 'pdf' : 'media';
    const candidateKeys: string[] = [];
    if (parsed.streamId) candidateKeys.push(`${kind}:sid:${parsed.streamId}`);
    if (parsed.id && !parsed.id.startsWith('0.')) candidateKeys.push(`${kind}:id:${parsed.id}`);
    if (parsed.assetId) candidateKeys.push(`${kind}:asset:${parsed.assetId}`);
    if (parsed.hlsUrl && parsed.type !== 'pdf') candidateKeys.push(`${kind}:hls:${parsed.hlsUrl}`);
    if (parsed.pdfUrl && parsed.type === 'pdf') candidateKeys.push(`${kind}:pdf:${parsed.pdfUrl}`);
    if (candidateKeys.length === 0) {
      candidateKeys.push(`${kind}:title:${parsed.title.toLowerCase()}`);
    }

    let existing: ParsedContentItem | undefined;
    for (const k of candidateKeys) {
      const hit = seenKeys.get(k);
      if (hit) {
        existing = hit;
        break;
      }
    }

    if (existing) {
      if (!existing.assetId && parsed.assetId) existing.assetId = parsed.assetId;
      if (!existing.hlsUrl && parsed.hlsUrl) existing.hlsUrl = parsed.hlsUrl;
      if (!existing.thumbnailUrl && parsed.thumbnailUrl) existing.thumbnailUrl = parsed.thumbnailUrl;
      if (!existing.durationText && parsed.durationText) existing.durationText = parsed.durationText;
      if (!existing.createdAt && parsed.createdAt) existing.createdAt = parsed.createdAt;
      if (parsed.isLive) existing.isLive = true;
      for (const k of candidateKeys) seenKeys.set(k, existing);
      continue;
    }

    for (const k of candidateKeys) seenKeys.set(k, parsed);

    if (parsed.type === 'pdf') {
      pdfs.push(parsed);
    } else {
      videos.push(parsed);
    }
  }

  return { videos, pdfs };
}

export function mergeParsedContentItems(
  primary: ParsedContentItem[],
  secondary: ParsedContentItem[]
): ParsedContentItem[] {
  const out: ParsedContentItem[] = [];
  const seen = new Map<string, ParsedContentItem>();
  const add = (item: ParsedContentItem) => {
    const kind = item.type === 'pdf' ? 'pdf' : 'media';
    const keys: string[] = [];
    if (item.streamId) keys.push(`${kind}:sid:${item.streamId}`);
    if (item.id && !item.id.startsWith('0.')) keys.push(`${kind}:id:${item.id}`);
    if (item.assetId) keys.push(`${kind}:asset:${item.assetId}`);
    if (item.hlsUrl && item.type !== 'pdf') keys.push(`${kind}:hls:${item.hlsUrl}`);
    if (item.pdfUrl && item.type === 'pdf') keys.push(`${kind}:pdf:${item.pdfUrl}`);
    if (keys.length === 0) keys.push(`${kind}:title:${item.title.toLowerCase()}`);

    let existing: ParsedContentItem | undefined;
    for (const k of keys) {
      const hit = seen.get(k);
      if (hit) {
        existing = hit;
        break;
      }
    }
    if (existing) {
      const copy = { ...existing };
      if (!copy.assetId && item.assetId) copy.assetId = item.assetId;
      if (!copy.hlsUrl && item.hlsUrl) copy.hlsUrl = item.hlsUrl;
      if (!copy.thumbnailUrl && item.thumbnailUrl) copy.thumbnailUrl = item.thumbnailUrl;
      if (!copy.durationText && item.durationText) copy.durationText = item.durationText;
      if (!copy.createdAt && item.createdAt) copy.createdAt = item.createdAt;
      if (item.isLive) copy.isLive = true;
      Object.assign(existing, copy);
      for (const k of keys) seen.set(k, existing);
      return;
    }
    const clone = { ...item };
    out.push(clone);
    for (const k of keys) seen.set(k, clone);
  };
  for (const item of primary) add(item);
  for (const item of secondary) add(item);
  return out;
}

function parseFolderNode(rawNode: any): TreeFolderNode {
  const id = String(rawNode._id || rawNode.id || Math.random());
  const name = String(rawNode.name || rawNode.title || 'Folder').trim();

  const childFolders: TreeFolderNode[] = Array.isArray(rawNode.children)
    ? rawNode.children.map(parseFolderNode)
    : [];

  const { videos, pdfs } = parseFolderContentBuckets(rawNode);

  let totalVideos = videos.length;
  let totalNotes = pdfs.length;
  for (const ch of childFolders) {
    totalVideos += ch.totalVideos;
    totalNotes += ch.totalNotes;
  }

  return {
    id,
    name,
    children: childFolders,
    videos,
    pdfs,
    totalVideos,
    totalNotes,
    totalExercises: 0,
    raw: rawNode,
  };
}

export function buildSyllabusTree(rawTree: any[]): TreeFolderNode[] {
  if (!Array.isArray(rawTree)) return [];
  return rawTree.map(parseFolderNode);
}

export function collectAllFromFolder(folder: TreeFolderNode): {
  videos: ParsedContentItem[];
  pdfs: ParsedContentItem[];
} {
  const videos: ParsedContentItem[] = [...folder.videos];
  const pdfs: ParsedContentItem[] = [...folder.pdfs];
  for (const child of folder.children) {
    const sub = collectAllFromFolder(child);
    videos.push(...sub.videos);
    pdfs.push(...sub.pdfs);
  }
  return { videos, pdfs };
}

function stripLectureBoilerplate(title: string): string {
  return String(title || '')
    .toLowerCase()
    .replace(/\b(?:chapter|ch|अध्याय|इकाई|unit)\s*[-–—_:./#]*\s*\d+/gi, ' ')
    .replace(/\b(?:class|std|kaksha)\s*[-–—_:./#]*\s*(?:9th|10th|11th|12th)\b/gi, ' ')
    .replace(/\b(?:9th|10th|11th|12th)\s*(?:class|std|kaksha)?\b/gi, ' ')
    .replace(/\b20\d{2}\s*[-–—]?\s*(?:20)?\d{0,2}\b/g, ' ');
}

function extractLectureSessionNum(title: string): number | null {
  const cleaned = stripLectureBoilerplate(title);
  const m1 = cleaned.match(
    /\b(?:part|class|lecture|lec|day|episode|ep|session)\s*[-–—_:./#]*\s*0*(\d+)\b/i
  );
  if (m1) return Number(m1[1]);
  const m2 = cleaned.match(/\b(?:panel|pannel)\s*pdf\s*[-–—_:#]*\s*0*(\d+)\b/i);
  if (m2) return Number(m2[1]);
  const m3 = cleaned.match(/\bl\s*[-–—_:#]\s*0*(\d+)\b/i);
  if (m3) return Number(m3[1]);
  return null;
}

function extractTitleDateKey(title: string): string | null {
  const m = String(title || '').match(/\b(\d{1,2})[-./](\d{1,2})[-./](20)?(\d{2})\b/);
  if (!m) return null;
  return `${Number(m[1])}-${Number(m[2])}-${m[4]}`;
}

function extractSessionSpecialTags(title: string): Set<string> {
  const s = String(title || '').toLowerCase();
  const tags = new Set<string>();
  if (/vvi\s*objective|top\s*\d+.*objective/.test(s)) tags.add('vvi_objective');
  if (/objective/.test(s)) tags.add('objective');
  if (/subjective/.test(s)) tags.add('subjective');
  if (/short\s*(&|and)?\s*long|long\s*(&|and)?\s*short/.test(s)) tags.add('short_long');
  if (/one\s*shot|oneshot|महामैराथन|marathon/.test(s)) tags.add('one_shot');
  if (/syllabus/.test(s)) tags.add('syllabus');
  if (/intro(duction)?|परिचय/.test(s)) tags.add('introduction');
  if (/revision/.test(s)) tags.add('revision');
  if (/practice\s*set|model\s*paper|question\s*bank/.test(s)) tags.add('practice_set');
  if (/formula|सूत्र/.test(s)) tags.add('formula');
  if (/summary|सारांश/.test(s)) tags.add('summary');
  if (/\bncert\b/.test(s)) tags.add('ncert');
  return tags;
}

const TOPIC_STOP_WORDS = new Set([
  'panel',
  'pannel',
  'pdf',
  'notes',
  'note',
  'part',
  'class',
  'lecture',
  'lec',
  'day',
  'chapter',
  'hindi',
  'english',
  'physics',
  'chemistry',
  'chemistory',
  'biology',
  'maths',
  'math',
  'history',
  'geography',
  'polity',
  'economics',
  'sanskrit',
  'science',
  'social',
  'grammar',
  'live',
  'video',
  'recorded',
  'व्याकरण',
  'हिंदी',
  'अंग्रेजी',
  'संस्कृत',
]);

function tokenizeLectureTopic(title: string): string[] {
  const s = stripLectureBoilerplate(title)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
  return s.split(/\s+/).filter((w) => w.length >= 2 && !TOPIC_STOP_WORDS.has(w));
}

export function findMatchingPdfForLecture(
  lecture: ParsedContentItem,
  pdfs: ParsedContentItem[]
): ParsedContentItem | null {
  if (lecture.pdfUrl) {
    return {
      id: `${lecture.id}-panel-pdf`,
      title: `${lecture.title} (Panel PDF)`,
      type: 'pdf',
      pdfUrl: lecture.pdfUrl,
      fileName: `${lecture.title}.pdf`,
      createdAt: lecture.createdAt,
    };
  }

  if (!Array.isArray(pdfs) || pdfs.length === 0) return null;

  const lecTitle = lecture.title || '';
  const lecNum = extractLectureSessionNum(lecTitle);
  const lecDate = extractTitleDateKey(lecTitle);
  const lecTags = extractSessionSpecialTags(lecTitle);
  const lecTokens = tokenizeLectureTopic(lecTitle);

  const panelPdfs = pdfs.filter((p) => /panel|pannel/i.test(p.title || ''));
  const numberedPanelCount = panelPdfs.filter((p) => extractLectureSessionNum(p.title || '') !== null).length;

  let best: ParsedContentItem | null = null;
  let bestScore = -1;

  for (const pdf of pdfs) {
    const pt = pdf.title || '';
    const isPanel = /panel|pannel/i.test(pt);
    const isNotesOnly = /\(\s*notes\s*\)|\bnotes\b/i.test(pt) && !isPanel;
    const pNum = extractLectureSessionNum(pt);
    const pDate = extractTitleDateKey(pt);
    const pTags = extractSessionSpecialTags(pt);
    const pTokens = tokenizeLectureTopic(pt);
    const sharedTokens = lecTokens.filter((t) => pTokens.includes(t));

    // Reject conflicting explicit dates when both titles contain a date
    if (lecDate && pDate && lecDate !== pDate) continue;

    let score = 0;

    if (lecNum !== null) {
      // Lecture specifies a Part / Class / Day / Lecture number: require exact match on that number
      if (pNum === null || pNum !== lecNum) continue;
      score += 100;
      if (isPanel) score += 45;
      if (isNotesOnly) score -= 25;
      score += sharedTokens.length * 15 - Math.abs(pTokens.length - sharedTokens.length) * 5;
    } else if (lecDate && pDate && lecDate === pDate) {
      // Explicit date match (common in Crash Course / Pariksha Special folders)
      score += 110 + (isPanel ? 40 : 0) + sharedTokens.length * 10;
    } else if (lecTags.size > 0) {
      // Lecture is a named special session (e.g. Objective Questions, One Shot, Syllabus)
      if (pNum !== null && !lecTags.has('syllabus')) continue;
      const sharedTags = Array.from(lecTags).filter((t) => pTags.has(t));
      if (sharedTags.length === 0) continue;
      if (
        lecTags.has('objective') &&
        !lecTags.has('subjective') &&
        pTags.has('subjective') &&
        !pTags.has('objective')
      ) {
        continue;
      }
      score +=
        sharedTags.length * 60 +
        (lecTags.has('vvi_objective') && pTags.has('vvi_objective') ? 40 : 0) +
        (isPanel ? 35 : 0) -
        (isNotesOnly ? 25 : 0) +
        sharedTokens.length * 15 -
        Math.abs(pTokens.length - sharedTokens.length) * 5;
    } else {
      // Topic-only lecture (e.g. "हिंदी व्याकरण // संज्ञा", "Chapter - 7 ( I am Like Grass )")
      if (isNotesOnly) continue;
      if (pTags.size > 0) continue;

      if (isPanel && numberedPanelCount <= 1 && pNum === 1 && sharedTokens.length > 0) {
        score += 80 + sharedTokens.length * 15 - Math.abs(pTokens.length - sharedTokens.length) * 5;
      } else if (isPanel && pNum === null && sharedTokens.length > 0) {
        score +=
          95 +
          sharedTokens.length * 20 -
          Math.abs(pTokens.length - sharedTokens.length) * 12;
      } else if (sharedTokens.length >= 2 && pNum === null) {
        score += 40 + sharedTokens.length * 15 - Math.abs(pTokens.length - sharedTokens.length) * 8;
      } else {
        continue;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = pdf;
    }
  }

  return best;
}

