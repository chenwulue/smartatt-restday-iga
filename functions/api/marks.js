const ATTENDANCE_API = 'https://yunzhijia.com/gateway/smartatt-core/statistics/personList?lappName=attendance';
const USER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const identityCache = new Map();

class InvalidTicketError extends Error {}

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function validDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function queryRange(request) {
  const url = new URL(request.url);
  const start = url.searchParams.get('start') || '';
  const end = url.searchParams.get('end') || '';
  const rangeDays = Math.round(
    (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000
  ) + 1;
  return { start, end, rangeDays };
}

async function verifyIdentity(request, range) {
  const authorization = request.headers.get('authorization') || '';
  const ticket = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const { start, end, rangeDays } = range;
  if (!ticket || ticket.length > 512 || !validDate(start) || !validDate(end) || start > end || rangeDays > 180) {
    throw new InvalidTicketError();
  }
  const cacheKey = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${ticket}\n${start}\n${end}`)
  ).then(hash => Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''));
  const cached = identityCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.userId;
  try {
    const response = await fetch(`${ATTENDANCE_API}&ticket=${encodeURIComponent(ticket)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json' },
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

async function authenticated(request) {
  const range = queryRange(request);
  if (!validDate(range.start) || !validDate(range.end) || range.start > range.end || range.rangeDays > 180) {
    throw new InvalidTicketError();
  }
  const userId = await verifyIdentity(request, range);
  return { userId, range };
}

export async function onRequestGet({ request, env }) {
  let identity;
  try {
    identity = await authenticated(request);
  } catch (error) {
    return json(
      { error: error instanceof InvalidTicketError ? 'invalid_ticket' : 'identity_unavailable' },
      error instanceof InvalidTicketError ? 401 : 503
    );
  }
  try {
    const { results } = await env.MARKS_DB.prepare(
      'SELECT mark_date, marked, updated_at FROM attendance_marks WHERE user_id = ? AND mark_date BETWEEN ? AND ?'
    ).bind(identity.userId, identity.range.start, identity.range.end).all();
    const marks = Object.create(null);
    for (const row of results) {
      if (validDate(row.mark_date) && (row.marked === 0 || row.marked === 1)) {
        marks[row.mark_date] = { marked: row.marked === 1, updatedAt: row.updated_at || '' };
      }
    }
    return json({ marks });
  } catch {
    return json({ error: 'sync_unavailable' }, 503);
  }
}

export async function onRequestPost({ request, env }) {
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
  let identity;
  try {
    identity = await authenticated(request);
  } catch (error) {
    return json(
      { error: error instanceof InvalidTicketError ? 'invalid_ticket' : 'identity_unavailable' },
      error instanceof InvalidTicketError ? 401 : 503
    );
  }
  try {
    const updatedAt = new Date().toISOString();
    await env.MARKS_DB.prepare(
      `INSERT INTO attendance_marks (id, user_id, mark_date, marked, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, mark_date) DO UPDATE SET
         marked = excluded.marked,
         updated_at = excluded.updated_at
       WHERE attendance_marks.marked != excluded.marked`
    ).bind(crypto.randomUUID(), identity.userId, date, marked ? 1 : 0, updatedAt).run();
    return json({ date, marked });
  } catch {
    return json({ error: 'sync_unavailable' }, 503);
  }
}
