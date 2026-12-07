import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whatsappChatUrl, validateWhatsappSettings, fetchEventContacts, createContactsVCard } from '../assets/js/whatsapp-helpers.js';
import { chooseDefaultEvent } from '../assets/js/event-helpers.js';

test('formats local and international numbers without changing the invite link', () => {
    const url = new URL(whatsappChatUrl('0801 234 5678', '234', 'https://chat.whatsapp.com/ABC123'));
    assert.equal(url.pathname, '/2348012345678');
    assert.match(url.searchParams.get('text'), /https:\/\/chat\.whatsapp\.com\/ABC123/);
    assert.equal(new URL(whatsappChatUrl('+44 7700 900123', '234', '')).pathname, '/447700900123');
    assert.equal(new URL(whatsappChatUrl('0044 7700 900123', '234', '')).pathname, '/447700900123');
});

test('preserves WhatsApp invite link query parameters', () => {
    const link = 'https://chat.whatsapp.com/CODE?s=cl&p=a&iam=2';
    const url = new URL(whatsappChatUrl('08012345678', '234', link));
    assert.equal(url.searchParams.get('text'), `Hello, here is the WhatsApp group invite link: ${link}`);
});

test('rejects invalid numbers, country codes and invite links', () => {
    assert.throws(() => whatsappChatUrl('08012345678', '', ''));
    assert.throws(() => whatsappChatUrl('phone 123', '234', ''));
    assert.throws(() => whatsappChatUrl('+123', '234', ''));
    assert.throws(() => whatsappChatUrl('+2348012345678', '234', 'https://example.com/invite'));
    assert.throws(() => whatsappChatUrl('+2348012345678', '234', 'https://chat.whatsapp.com.example.com/CODE?s=cl'));
    assert.throws(() => whatsappChatUrl('+2348012345678', '234', 'https://user@chat.whatsapp.com/CODE'));
    assert.throws(() => whatsappChatUrl('+2348012345678', '234', 'https://chat.whatsapp.com/CODE/extra'));
});

test('validates and normalizes shared event settings', () => {
    assert.deepEqual(validateWhatsappSettings(' +234 ', ' https://chat.whatsapp.com/CODE?s=cl&p=a&iam=2 '), {
        countryCode: '234', groupLink: 'https://chat.whatsapp.com/CODE?s=cl&p=a&iam=2'
    });
    assert.deepEqual(validateWhatsappSettings('44', ''), { countryCode: '44', groupLink: '' });
    assert.throws(() => validateWhatsappSettings('', ''));
    assert.throws(() => validateWhatsappSettings('234', 'https://chat.whatsapp.com/CODE?bad value'));
    assert.throws(() => validateWhatsappSettings('234', `https://chat.whatsapp.com/CODE?x=${'a'.repeat(2048)}`));
});

test('chooses the active event, then the nearest upcoming open event', () => {
    const now = new Date(2026, 10, 23);
    const active = { id: 1, start_date: '2026-11-22', end_date: '2026-11-24' };
    const upcoming = { id: 2, start_date: '2026-11-30', end_date: '2026-12-01' };
    const later = { id: 3, start_date: '2026-12-03', end_date: '2026-12-04' };
    assert.equal(chooseDefaultEvent([later, active, upcoming], now), active);
    assert.equal(chooseDefaultEvent([later, upcoming], now), upcoming);
    assert.equal(chooseDefaultEvent([], now), null);
});

test('exports event-prefixed VCF contacts with normalized numbers and escaped names', () => {
    const result = createContactsVCard('Event, 2026', [
        { surname: 'Doe; Jr', first_name: 'Jane\nSmith', phone: '0801 234 5678' },
        { surname: 'Long', first_name: 'é'.repeat(60), phone: '+44 7700 900123' },
        { surname: 'Missing', phone: null },
        { phone: '08012345678' }
    ]);
    assert.equal(result.count, 2);
    assert.equal(result.skipped, 2);
    const unfolded = result.content.replace(/\r\n /g, '');
    assert.match(unfolded, /FN:Event\\, 2026 - Doe\\; Jr Jane\\nSmith\r\n/);
    assert.match(unfolded, /TEL;TYPE=CELL:\+2348012345678\r\n/);
    assert.match(unfolded, /TEL;TYPE=CELL:\+447700900123\r\n/);
    assert.equal((unfolded.match(/BEGIN:VCARD\r\nVERSION:3\.0/g) || []).length, 2);
    for (const line of result.content.split('\r\n')) {
        assert.ok(Buffer.byteLength(line, 'utf8') <= 75);
    }
    assert.deepEqual(createContactsVCard('Event', []), { content: '', count: 0, skipped: 0 });
});

test('fetches all event pages without table filters and rejects incomplete exports', async () => {
    const requests = [];
    const get = async url => {
        requests.push(url);
        const page = Number(new URL(url, 'https://example.test').searchParams.get('page'));
        return { data: [{ id: page }], meta: { page, pages: 2, total: 2 } };
    };
    assert.deepEqual(await fetchEventContacts('42', get), [{ id: 1 }, { id: 2 }]);
    assert.deepEqual(requests, [
        '/registration/whatsapp.php?event_id=42&page=1',
        '/registration/whatsapp.php?event_id=42&page=2'
    ]);
    await assert.rejects(() => fetchEventContacts('42', async url => {
        const page = Number(new URL(url, 'https://example.test').searchParams.get('page'));
        return { data: [{ id: 1 }], meta: { page, pages: 2, total: 2 } };
    }), /changed or could not be read/);
    await assert.rejects(() => fetchEventContacts('42', async url => {
        if (new URL(url, 'https://example.test').searchParams.get('page') === '1') {
            return { data: [{ id: 1 }], meta: { page: 1, pages: 2, total: 2 } };
        }
        throw new Error('Network failed');
    }), /Network failed/);
});
