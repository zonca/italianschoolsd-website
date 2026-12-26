const session = require('../../site/data/adult_january_may_2027.json');

const RESEND_URL = 'https://api.resend.com/emails';
const SITE_URL = 'https://www.italianschoolsd.com';
const PAGE_URL = `${SITE_URL}/adults/`;
const LANGUAGES_URL = `${SITE_URL}/world-languages/`;
// Public subscription endpoint of our newsletter, list "Italian school of San Diego programs for adults".
const SUBSCRIBE_URL = 'https://list.italysd.com/api/public/subscription';
const ADULT_LIST_UUID = 'b922e26c-691b-4148-8d2c-609030a66ebc';
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(payload),
  };
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function formatTime(time) {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

function formatDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', timeZone: 'UTC',
  });
}

// Same source as the class pages, so the email always matches the website.
function classGroups() {
  return Object.values(session.pages).map((page) => ({
    label: page.label,
    url: `${SITE_URL}${page.pagePath}`,
    classes: session.classes
      .filter((item) => page.levels.includes(item.level))
      .sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day)
        || a.startTime.localeCompare(b.startTime))
      .map((item) => ({
        level: item.level,
        url: `${SITE_URL}${page.pagePath}#${item.anchor}`,
        when: `${item.day}s, ${formatTime(item.startTime)}-${formatTime(item.endTime)}`,
        where: item.location,
        starts: `starts ${formatDate(item.dates[0])}`,
      })),
  }));
}

function buildMessage() {
  const groups = classGroups();
  const intro = `Here is the reminder you asked for: our ${session.term} Italian classes for adults. Choose a class to see all dates, tuition, and enrollment options.`;

  const text = [
    'Ciao,',
    '',
    intro,
    '',
    ...groups.flatMap((group) => [
      `${group.label}: ${group.url}`,
      ...group.classes.map((item) => `- ${item.level}: ${item.when}, ${item.where}, ${item.starts}`),
      '',
    ]),
    'All times are Pacific Time.',
    '',
    `All adult classes: ${PAGE_URL}`,
    `Beginner German and Spanish: ${LANGUAGES_URL}`,
    '',
    'Questions, or not sure about your level? Just reply to this email.',
    '',
    'Italian school of San Diego LLC',
  ].join('\n');

  const link = 'color:#0064aa;font-weight:bold';
  const html = `
    <div style="font-family:Arial,sans-serif;line-height:1.5;color:#17202a;max-width:620px;margin:auto">
      <div style="background:#0064aa;color:#fff;padding:20px 24px">
        <h1 style="font-size:24px;line-height:1.2;margin:0">Italian classes for adults</h1>
        <p style="margin:6px 0 0">${session.term}</p>
      </div>
      <div style="padding:20px 24px;border:1px solid #d8e2ea;border-top:0">
        <p style="margin-top:0">Ciao,</p>
        <p>${intro}</p>
        ${groups.map((group) => `
        <h2 style="font-size:19px;margin:22px 0 6px">${group.label}</h2>
        ${group.classes.map((item) => `<p style="margin:0 0 10px"><a href="${item.url}" style="${link}">${item.level}, ${item.where}</a><br>${item.when}, ${item.starts}</p>`).join('\n        ')}`).join('')}
        <p>All times are Pacific Time.</p>
        <p style="margin:22px 0"><a href="${PAGE_URL}" style="background:#0064aa;color:#fff;font-weight:bold;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">See all adult classes</a></p>
        <p>We also offer <a href="${LANGUAGES_URL}" style="${link}">beginner German and Spanish</a>.</p>
        <p>Questions, or not sure about your level? Just reply to this email.</p>
        <p style="margin-bottom:0">Italian school of San Diego LLC</p>
      </div>
    </div>`;

  return { text, html };
}

async function sendReminder(email) {
  const message = buildMessage();
  const response = await fetch(RESEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: 'Italian school of San Diego <classes@sandiegodata.science>',
      to: email,
      bcc: 'andrea.zonca@gmail.com',
      reply_to: 'info@italianschoolsd.com',
      subject: `Your reminder: Italian classes for adults, ${session.term}`,
      text: message.text,
      html: message.html,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Resend request failed: ${response.status} ${body}`);
  }
}

// The reminder is already sent at this point, so a failure here is reported, not thrown.
async function subscribeToAdultList(email) {
  try {
    const response = await fetch(SUBSCRIBE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, list_uuids: [ADULT_LIST_UUID] }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Listmonk request failed: ${response.status}`);
    return true;
  } catch (error) {
    console.error('Adult classes mailing list subscription failed', error);
    return false;
  }
}

exports.handler = async function handler(event) {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  if (!process.env.RESEND_API_KEY) {
    console.error('Adult classes reminder unavailable: RESEND_API_KEY is not configured');
    return jsonResponse(503, { error: 'Email service is temporarily unavailable.' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}') || {};
  } catch (_error) {
    return jsonResponse(400, { error: 'Invalid request.' });
  }

  // Honeypot: only bots fill in the hidden website field.
  if (body.website) {
    return jsonResponse(200, { ok: true });
  }

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return jsonResponse(400, { error: 'Enter a valid email address.' });
  }

  try {
    await sendReminder(email);
  } catch (error) {
    console.error('Adult classes reminder failed', error);
    return jsonResponse(502, { error: 'Unable to send the email.' });
  }

  const subscribed = body.subscribe === true && await subscribeToAdultList(email);
  return jsonResponse(200, { ok: true, subscribed });
};

exports._test = { buildMessage, classGroups };
