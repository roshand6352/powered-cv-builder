import { looksLikeHtml, richTextToPlainText, sanitizeRichText } from '../shared/rich-text-sanitize';

const PAGE_SECTION_ORDER = [
    '.cl-header',
    '.cl-date',
    '.cl-recipient',
    '.cl-subject',
    '.cl-greeting',
    '.cl-paragraph',
    '.cl-body',
    '.cl-closing',
    '.cl-signature',
];

function insertIntoPage(page, element, anchorSelector) {
    const idx = PAGE_SECTION_ORDER.indexOf(anchorSelector);

    if (idx === -1) {
        page.appendChild(element);

        return;
    }

    for (let i = idx + 1; i < PAGE_SECTION_ORDER.length; i += 1) {
        const next = page.querySelector(PAGE_SECTION_ORDER[i]);

        if (next) {
            page.insertBefore(element, next);

            return;
        }
    }

    const watermark = page.querySelector('.pdf-watermark, .cl-watermark');

    if (watermark) {
        page.insertBefore(element, watermark);
    } else {
        page.appendChild(element);
    }
}

function patchTextSection(doc, page, selector, value, className) {
    const text = `${value ?? ''}`.trim();
    let element = doc.querySelector(selector);

    if (! text) {
        element?.remove();

        return;
    }

    if (! element) {
        element = doc.createElement('div');
        element.className = className;
        insertIntoPage(page, element, selector);
    }

    element.textContent = text;
}

/**
 * Match the PDF cleaner for the live preview only.
 * Quill stores bullets as <ol><li data-list="bullet"> plus &nbsp; between words.
 * Sanitising first drops data-list, so the preview showed numbered lists and
 * lines that could not wrap. The downloaded PDF already normalises this.
 */
function preparePreviewHtml(value) {
    let html = String(value ?? '').trim();

    if (! html) {
        return '';
    }

    html = html.replace(/(?<=\S)(?:&nbsp;|\u00A0)(?=\S)/g, ' ');

    if (looksLikeHtml(html) && /data-list|ql-ui/i.test(html)) {
        const parsed = new DOMParser().parseFromString(`<div id="cl-list-root">${html}</div>`, 'text/html');
        const root = parsed.getElementById('cl-list-root');

        if (root) {
            root.querySelectorAll('span.ql-ui').forEach((marker) => marker.remove());

            root.querySelectorAll('ol, ul').forEach((list) => {
                const typed = [...list.children].filter((child) => child.tagName === 'LI' && child.hasAttribute('data-list'));

                if (typed.length === 0) {
                    return;
                }

                let current = null;
                let currentType = null;

                [...list.childNodes].forEach((child) => {
                    if (child.nodeType !== 1 || child.tagName !== 'LI') {
                        return;
                    }

                    const type = (child.getAttribute('data-list') || '').toLowerCase() === 'bullet' ? 'ul' : 'ol';

                    if (! current || currentType !== type) {
                        current = parsed.createElement(type);
                        currentType = type;
                        list.parentNode.insertBefore(current, list);
                    }

                    child.removeAttribute('data-list');
                    current.appendChild(child);
                });

                list.remove();
            });

            html = root.innerHTML;
        }
    }

    return sanitizeRichText(html);
}

function patchRichSection(doc, page, wrapperSelector, className, value) {
    const html = preparePreviewHtml(value);
    const hasContent = richTextToPlainText(html) !== '';
    let wrapper = doc.querySelector(wrapperSelector);

    if (! hasContent) {
        wrapper?.remove();

        return;
    }

    if (! wrapper) {
        wrapper = doc.createElement('div');
        wrapper.className = className;
        insertIntoPage(page, wrapper, wrapperSelector);

        const rich = doc.createElement('div');
        rich.className = 'cl-rich-text';
        wrapper.appendChild(rich);
    }

    let rich = wrapper.querySelector('.cl-rich-text');

    if (! rich) {
        rich = doc.createElement('div');
        rich.className = 'cl-rich-text';
        wrapper.appendChild(rich);
    }

    rich.innerHTML = sanitizeRichText(html) || '<p><br></p>';
}

function patchRecipient(doc, page, fields) {
    const name = `${fields.hiring_manager_name ?? ''}`.trim();
    const company = `${fields.company_name ?? ''}`.trim();
    const addressHtml = preparePreviewHtml(fields.company_address ?? '');
    const hasAddress = richTextToPlainText(addressHtml) !== '';

    if (! name && ! company && ! hasAddress) {
        doc.querySelector('.cl-recipient')?.remove();

        return;
    }

    let block = doc.querySelector('.cl-recipient');

    if (! block) {
        block = doc.createElement('div');
        block.className = 'cl-section cl-recipient';
        insertIntoPage(page, block, '.cl-recipient');
    }

    block.innerHTML = '';

    if (name) {
        const line = doc.createElement('div');
        const strong = doc.createElement('strong');
        strong.textContent = name;
        line.appendChild(strong);
        block.appendChild(line);
    }

    if (company) {
        const line = doc.createElement('div');
        line.textContent = company;
        block.appendChild(line);
    }

    if (hasAddress) {
        const line = doc.createElement('div');
        line.className = 'cl-address cl-rich-text';
        line.innerHTML = sanitizeRichText(addressHtml);
        block.appendChild(line);
    }
}

/**
 * Instant client-side preview update — no server round trip.
 *
 * @param {Document} doc
 * @param {Record<string, string>} fields
 */
export function applyCoverLetterPreviewPatch(doc, fields) {
    const page = doc?.querySelector('.cl-page');

    if (! page) {
        return false;
    }

    patchRecipient(doc, page, fields);
    patchTextSection(doc, page, '.cl-subject', fields.subject, 'cl-section cl-subject');
    patchTextSection(doc, page, '.cl-greeting', fields.greeting, 'cl-section cl-greeting');
    patchRichSection(doc, page, '.cl-paragraph', 'cl-section cl-paragraph', fields.introduction);
    patchRichSection(doc, page, '.cl-body', 'cl-section cl-body', fields.body);
    patchTextSection(doc, page, '.cl-closing', fields.closing_paragraph, 'cl-closing');
    patchTextSection(doc, page, '.cl-signature', fields.signature_name, 'cl-signature');

    return true;
}
