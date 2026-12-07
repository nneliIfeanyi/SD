function normalizeCountryCode(countryCode) {
    const code = countryCode.trim().replace(/^\+/, '');
    if (!/^[1-9]\d{0,2}$/.test(code)) {
        throw new Error('Enter a valid local country code.');
    }
    return code;
}

function validateInviteLink(groupLink) {
    const link = groupLink.trim();
    if (link) {
        let inviteUrl;
        try {
            inviteUrl = new URL(link);
        } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            throw new Error('Enter a valid WhatsApp group invite link.');
        }
        if (new TextEncoder().encode(link).length > 2048 || /[\s\x00-\x1f\x7f]/.test(link) ||
            inviteUrl.protocol !== 'https:' || inviteUrl.hostname !== 'chat.whatsapp.com' ||
            inviteUrl.port || inviteUrl.username || inviteUrl.password ||
            !/^\/[A-Za-z0-9]+\/?$/.test(inviteUrl.pathname)) {
            throw new Error('Enter a valid WhatsApp group invite link.');
        }
    }
    return link;
}

export function validateWhatsappSettings(countryCode, groupLink) {
    return { countryCode: normalizeCountryCode(countryCode), groupLink: validateInviteLink(groupLink) };
}

class InvalidPhoneError extends Error {}

function normalizePhone(phone, countryCode) {
    const raw = (phone || '').trim();
    if (!/^\+?[\d\s().-]+$/.test(raw)) {
        throw new InvalidPhoneError('The phone number is invalid.');
    }

    let number = raw.replace(/[\s().-]/g, '');
    if (number.startsWith('+')) {
        number = number.slice(1);
    } else if (number.startsWith('00')) {
        number = number.slice(2);
    } else if (number.startsWith('0')) {
        number = normalizeCountryCode(countryCode) + number.slice(1);
    }
    if (!/^[1-9]\d{7,14}$/.test(number)) {
        throw new InvalidPhoneError('Use a valid international number or a local number starting with 0.');
    }
    return number;
}

export function whatsappChatUrl(phone, countryCode, groupLink) {
    const number = normalizePhone(phone, countryCode);
    const link = validateInviteLink(groupLink);
    const url = new URL(`https://wa.me/${number}`);
    if (link) {
        url.searchParams.set('text', `Hello, here is the WhatsApp group invite link: ${link}`);
    }
    return url.href;
}

export async function fetchEventContacts(eventId, get) {
    const contacts = [];
    const ids = new Set();
    let total;
    let pages;
    for (let page = 1; page === 1 || page <= pages; page++) {
        const params = new URLSearchParams({ event_id: eventId, page: String(page) });
        const response = await get(`/registration/whatsapp.php?${params}`);
        const meta = response.meta;
        if (!Array.isArray(response.data) || !meta || !Number.isInteger(meta.total) ||
            meta.total < 0 || !Number.isInteger(meta.pages) || meta.pages < 0 ||
            meta.page !== page || (page > 1 && (meta.total !== total || meta.pages !== pages))) {
            throw new Error('Registration list changed or could not be read. Please try exporting again.');
        }
        total = meta.total;
        pages = meta.pages;
        for (const contact of response.data) {
            const id = String(contact.id);
            if (contact.id == null || ids.has(id)) {
                throw new Error('Registration list changed or could not be read. Please try exporting again.');
            }
            ids.add(id);
            contacts.push(contact);
        }
    }
    if (contacts.length !== total) {
        throw new Error('Registration list changed or could not be read. Please try exporting again.');
    }
    return contacts;
}

function escapeVCardText(value) {
    return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n')
        .replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function foldVCardLine(line) {
    const encoder = new TextEncoder();
    const lines = [];
    let part = '';
    let bytes = 0;
    for (const character of line) {
        const length = encoder.encode(character).length;
        if (bytes + length > 75) {
            lines.push(part);
            part = ' ';
            bytes = 1;
        }
        part += character;
        bytes += length;
    }
    lines.push(part);
    return lines.join('\r\n');
}

export function createContactsVCard(eventName, contacts) {
    const cards = [];
    let skipped = 0;
    for (const contact of contacts) {
        const name = [contact.surname, contact.first_name, contact.other_name].filter(Boolean).join(' ').trim();
        if (!name) {
            skipped++;
            continue;
        }
        let phone;
        try {
            phone = normalizePhone(contact.phone, '234');
        } catch (error) {
            if (!(error instanceof InvalidPhoneError)) throw error;
            skipped++;
            continue;
        }
        const displayName = escapeVCardText(`${eventName} - ${name}`);
        cards.push(['BEGIN:VCARD', 'VERSION:3.0', `N:${displayName};;;;`, `FN:${displayName}`,
            `TEL;TYPE=CELL:+${phone}`, 'END:VCARD'].map(foldVCardLine).join('\r\n'));
    }
    return { content: cards.length ? `${cards.join('\r\n')}\r\n` : '', count: cards.length, skipped };
}
