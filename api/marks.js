import { createHash } from 'node:crypto';
import { create, list, update } from '@iga-pages/data';

const ATTENDANCE_API = 'https://yunzhijia.com/gateway/smartatt-core/statistics/personList?lappName=attendance';
const KIND = 'attendance-mark-v1';
const USER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const identityCache = new Map();

class InvalidTicketError extends Error {}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function validDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

async function verifyIdentity(request) {
  const authorization = request.headers.get('authorization') || '';
  const ticket = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const url = new URL(request.url);
  const start = url.searchParams.get('start') || '';
  const end = url.searchParams.get('end') || '';
  if (!ticket || ticket.length > 512 || !validDate(start) || !validDate(end) || start > end) {
    throw new InvalidTicketError();
  }
  const rangeDays = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
  if (rangeDays > 180) throw new InvalidTicketError();
  const cacheKey = createHash('sha256').update(`${ticket}\n${start}\n${end}`).digest('hex');
  const cached = identityCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.userId;
  try {
    const response = await fetch(`${ATTENDANCE_API}&ticket=${encodeURIComponent(ticket)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json;charset=UTF-8', 'Accept': 'application/json' },
      body: JSON.stringify({
        statisticsId: '', groupIds: [], id: '', page: 1, limit: 1,
        pageType: 'FIRST', startDay: start, endDay: end,
        longNumbers: [], withQuit: false, statisticsType: 1, prefixType: 1,
        dayStatistics: false, resultType: 9, dailyResultType: 0, dayType: 0,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new InvalidTicketError();
      throw new Error('attendance_unavailable');
    }
    const data = await response.json();
    if (data.success === false || (data.errorCode != null && Number(data.errorCode) !== 200)) {
      if ([401, 403].includes(Number(data.errorCode))) throw new InvalidTicketError();
      throw new Error('attendance_unavailable');
    }
    const userId = data.data?.list?.find(record => typeof record.oid === 'string' && USER_ID.test(record.oid))?.oid;
    if (!userId) throw new InvalidTicketError();
    if (identityCache.size >= 100) identityCache.delete(identityCache.keys().next().value);
    identityCache.set(cacheKey, { userId, expiresAt: Date.now() + 300000 });
    return userId;
  } catch (error) {
    if (error instanceof InvalidTicketError) throw error;
    throw new Error('attendance_unavailable');
  }
}

async function findRecords(userId, markDate) {
  const filter = { kind: KIND, userId };
  if (markDate) filter.markDate = markDate;
  const records = [];
  let pageNumber = 1;
  let totalCount = 0;
  do {
    const page = await list({ filter, pageNumber, pageSize: 100 });
    records.push(...(page.Items || []));
    totalCount = page.TotalCount || records.length;
    pageNumber += 1;
  } while (records.length < totalCount && pageNumber <= 100);
  return records;
}

function newest(records) {
  return records.reduce((latest, record) => {
    if (!latest) return record;
    return String(record.UpdatedAt || '') > String(latest.UpdatedAt || '') ? record : latest;
  }, null);
}

export async function GET(request) {
  let userId;
  try {
    userId = await verifyIdentity(request);
  } catch (error) {
    return json({ error: error instanceof InvalidTicketError ? 'invalid_ticket' : 'identity_unavailable' }, error instanceof InvalidTicketError ? 401 : 503);
  }
  try {
    const records = await findRecords(userId);
    const marks = {};
    for (const record of records) {
      if (!validDate(record.markDate) || typeof record.marked !== 'boolean') continue;
      const current = marks[record.markDate];
      if (current === undefined || String(record.UpdatedAt || '') > String(current.updatedAt || '')) {
        marks[record.markDate] = { marked: record.marked, updatedAt: record.UpdatedAt || '' };
      }
    }
    return json({ marks });
  } catch {
    return json({ error: 'sync_unavailable' }, 503);
  }
}

export async function POST(request) {
  let body;
  try {
    const text = await request.text();
    if (text.length > 4096) return json({ error: 'invalid_request' }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  const { date, marked } = body || {};
  if (!validDate(date) || typeof marked !== 'boolean') return json({ error: 'invalid_request' }, 400);
  let userId;
  try {
    userId = await verifyIdentity(request);
  } catch (error) {
    return json({ error: error instanceof InvalidTicketError ? 'invalid_ticket' : 'identity_unavailable' }, error instanceof InvalidTicketError ? 401 : 503);
  }
  try {
    const existing = newest(await findRecords(userId, date));
    if (existing) {
      if (existing.marked !== marked) await update(existing.ID, { marked, updatedAt: new Date().toISOString() });
    } else {
      await create({ kind: KIND, userId, markDate: date, marked, updatedAt: new Date().toISOString() });
    }
    return json({ date, marked });
  } catch {
    return json({ error: 'sync_unavailable' }, 503);
  }
}
