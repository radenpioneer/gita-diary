export const DIARY_INDEX_PAGE_SIZE = 30;

export function getDiaryIndexPage(entries, requestedPage = 1) {
  const orderedEntries = entries
    .map((entry, sourceOrder) => ({ entry, sourceOrder }))
    .sort((left, right) => {
      const byPublicationTime = Date.parse(right.entry.publishedAt) - Date.parse(left.entry.publishedAt);
      return byPublicationTime || left.sourceOrder - right.sourceOrder;
    })
    .map(({ entry }) => entry);
  const totalPages = Math.ceil(orderedEntries.length / DIARY_INDEX_PAGE_SIZE);
  const page = Number.isInteger(requestedPage) && requestedPage >= 1 && requestedPage <= Math.max(totalPages, 1)
    ? requestedPage
    : 1;
  const start = (page - 1) * DIARY_INDEX_PAGE_SIZE;

  return {
    entries: orderedEntries.slice(start, start + DIARY_INDEX_PAGE_SIZE),
    page,
    totalPages,
    previousPage: page > 1 ? page - 1 : null,
    nextPage: page < totalPages ? page + 1 : null,
  };
}

function capIndexLabel(value) {
  const characters = Array.from(value.trim());
  return characters.length > 80 ? `${characters.slice(0, 79).join('')}…` : characters.join('');
}

export function getDiaryIndexLabel(entry) {
  if (entry.title?.trim()) return capIndexLabel(entry.title);
  const content = entry.content.trim();
  const firstSentence = content.match(/[\s\S]*?(?:[.!?](?=\s|$)|$)/)?.[0] ?? content;
  return capIndexLabel(firstSentence);
}

export function formatDiaryIndexDate(value) {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(value));
}

export function formatDiaryRelativeTime(value, now = Date.now()) {
  const seconds = (new Date(value).getTime() - now) / 1000;
  const units = [
    ['year', 365 * 24 * 60 * 60],
    ['month', 30 * 24 * 60 * 60],
    ['week', 7 * 24 * 60 * 60],
    ['day', 24 * 60 * 60],
    ['hour', 60 * 60],
    ['minute', 60],
  ];
  const formatter = new Intl.RelativeTimeFormat('id-ID', { numeric: 'auto' });
  for (const [unit, secondsPerUnit] of units) {
    if (Math.abs(seconds) >= secondsPerUnit) {
      return formatter.format(Math.round(seconds / secondsPerUnit), unit);
    }
  }
  return formatter.format(Math.round(seconds), 'second');
}

export function diaryIndexPagePath(page) {
  return page === 1 ? '/' : `/page/${page}/`;
}
