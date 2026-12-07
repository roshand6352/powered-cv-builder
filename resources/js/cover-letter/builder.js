import axios from 'axios';
import Alpine from 'alpinejs';
import { prepareEditorHtml } from '../shared/rich-text-sanitize';
import { openAiUpgradeModal } from '../shared/ai-upgrade';
import { applyCoverLetterPreviewPatch } from './preview-patcher';
import { downloadCoverLetterPdf } from './pdf-download';
import { cvPdfReadySheet } from '../cv/pdf-download';

const CONTENT_FIELDS = [
    'company_name',
    'job_title',
    'hiring_manager_name',
    'company_address',
    'subject',
    'greeting',
    'introduction',
    'body',
    'closing_paragraph',
    'signature_name',
];

export function registerCoverLetterBuilder() {
    Alpine.data('coverLetterBuilder', (payload = {}) => ({
        urls: payload.urls ?? {},
        cv: payload.cv ?? null,
        templates: payload.templates ?? [],
        aiUsage: payload.aiUsage ?? { used: 0, limit: 0, remaining: 0 },
        hasAiAccess: payload.hasAiAccess ?? true,

        title: payload.coverLetter?.title ?? '',
        template: payload.template?.slug ?? '',
        fields: { ...emptyFields(), ...(payload.coverLetter?.fields ?? {}) },

        jobDescription: '',
        tone: 'professional',

        saveStatus: 'idle',
        saveError: null,
        isDirty: false,
        aiLoading: false,
        aiError: null,
        pdfStatus: 'idle',
        pdfError: null,
        ...cvPdfReadySheet(),

        previewTimer: null,
        autosaveTimer: null,
        localPreviewFrame: null,
        serverPreviewDebounceMs: 900,
        previewFrameReady: false,
        lastPreviewHtml: '',
        previewRequestId: 0,
        previewAbortController: null,
        previewTemplateKey: '',

        init() {
            this.previewTemplateKey = this.template;
            this.refreshPreview({ forceFull: true });
            this.$nextTick(() => {
                const stage = this.$refs.previewStage;

                if (! stage || typeof ResizeObserver === 'undefined') {
                    return;
                }

                this.previewResizeObserver = new ResizeObserver(() => this.fitPreviewFrame());
                this.previewResizeObserver.observe(stage);
            });
        },

        destroy() {
            this.previewResizeObserver?.disconnect();
        },

        onInput() {
            this.isDirty = true;
            this.applyLocalPreview();
            this.scheduleServerPreview();
            this.scheduleAutosave();
        },

        onTemplateChange() {
            this.isDirty = true;
            this.previewTemplateKey = this.template;
            this.lastPreviewHtml = '';
            this.refreshPreview({ forceFull: true });
            this.scheduleAutosave();
        },

        renderPayload() {
            return {
                ...this.collectFields(),
                template: this.template,
            };
        },

        collectFields() {
            const data = { title: this.title };
            CONTENT_FIELDS.forEach((key) => {
                data[key] = this.fields[key] ?? '';
            });
            return data;
        },

        scheduleServerPreview() {
            clearTimeout(this.previewTimer);
            this.previewTimer = setTimeout(() => {
                this.refreshPreview();
            }, this.serverPreviewDebounceMs);
        },

        applyLocalPreview() {
            if (! this.previewFrameReady) {
                return;
            }

            const frame = this.$refs.preview;
            const doc = frame?.contentDocument;

            if (! doc) {
                return;
            }

            if (this.localPreviewFrame) {
                window.cancelAnimationFrame(this.localPreviewFrame);
            }

            const scroll = this.capturePreviewScroll();

            this.localPreviewFrame = window.requestAnimationFrame(() => {
                this.localPreviewFrame = null;

                if (applyCoverLetterPreviewPatch(doc, this.fields)) {
                    this.fitPreviewFrame();
                    this.restorePreviewScroll(scroll);
                }
            });
        },

        capturePreviewScroll() {
            const frame = this.$refs.preview;

            return {
                panel: this.$refs.previewPanel?.scrollTop ?? 0,
                iframe: frame?.contentWindow?.scrollY ?? 0,
            };
        },

        restorePreviewScroll(scroll) {
            if (this.$refs.previewPanel) {
                this.$refs.previewPanel.scrollTop = scroll.panel;
            }

            const frameWindow = this.$refs.preview?.contentWindow;

            if (frameWindow) {
                frameWindow.scrollTo(0, scroll.iframe);
            }
        },

        updatePreviewFrame(html, scroll, { forceFull = false } = {}) {
            const frame = this.$refs.preview;

            if (! frame) {
                return;
            }

            const afterWrite = () => {
                window.requestAnimationFrame(() => {
                    this.fitPreviewFrame();
                    this.restorePreviewScroll(scroll);
                    this.applyLocalPreview();
                });
            };

            if (
                ! forceFull
                && this.previewFrameReady
                && this.patchPreviewPage(html, frame)
            ) {
                afterWrite();

                return;
            }

            if (this.previewFrameReady && frame.contentDocument?.documentElement) {
                const doc = frame.contentDocument;
                doc.open();
                doc.write(html);
                doc.close();
                this.previewFrameReady = true;
                afterWrite();

                return;
            }

            frame.srcdoc = html;
            this.previewFrameReady = true;
            frame.onload = () => {
                afterWrite();
                frame.onload = null;
            };
        },

        fitPreviewFrame() {
            const frame = this.$refs.preview;
            const stage = this.$refs.previewStage;
            const doc = frame?.contentDocument;
            const pageWidth = 794;

            if (! frame || ! doc?.body) {
                return;
            }

            const height = Math.max(
                doc.querySelector('.cl-page')?.scrollHeight ?? 0,
                doc.body?.scrollHeight ?? 0,
                doc.documentElement?.scrollHeight ?? 0,
                1123,
            );

            frame.style.width = `${pageWidth}px`;
            frame.style.height = `${height}px`;

            const available = stage?.clientWidth || pageWidth;
            const scale = Math.min(1, available / pageWidth);
            frame.style.transformOrigin = 'top left';
            frame.style.transform = `scale(${scale})`;

            if (stage) {
                stage.style.height = `${Math.round(height * scale)}px`;
            }
        },

        patchPreviewPage(html, frame) {
            const doc = frame.contentDocument;

            if (! doc) {
                return false;
            }

            const parsed = new DOMParser().parseFromString(html, 'text/html');
            const nextPage = parsed.querySelector('.cl-page');
            const currentPage = doc.querySelector('.cl-page');

            if (! nextPage || ! currentPage) {
                return false;
            }

            currentPage.replaceWith(doc.importNode(nextPage, true));

            return true;
        },

        async refreshPreview({ forceFull = false } = {}) {
            if (! this.urls.render) {
                return;
            }

            const templateChanged = this.template !== this.previewTemplateKey;

            if (templateChanged) {
                forceFull = true;
                this.previewTemplateKey = this.template;
                this.lastPreviewHtml = '';
            }

            this.previewAbortController?.abort();
            const controller = new AbortController();
            this.previewAbortController = controller;
            const requestId = ++this.previewRequestId;
            const scroll = this.capturePreviewScroll();

            try {
                const { data } = await axios.post(this.urls.render, this.renderPayload(), {
                    headers: { Accept: 'text/html' },
                    responseType: 'text',
                    signal: controller.signal,
                });

                if (requestId !== this.previewRequestId) {
                    return;
                }

                if (! forceFull && data === this.lastPreviewHtml) {
                    return;
                }

                this.updatePreviewFrame(data, scroll, { forceFull });
                this.lastPreviewHtml = data;
            } catch (error) {
                if (controller.signal.aborted || error.code === 'ERR_CANCELED') {
                    return;
                }

                // Preview failures are non-blocking.
            }
        },

        scheduleAutosave() {
            clearTimeout(this.autosaveTimer);
            this.autosaveTimer = setTimeout(() => this.autosave(), 2500);
        },

        async autosave() {
            if (! this.isDirty || ! this.urls.autosave) {
                return;
            }

            this.saveStatus = 'saving';

            try {
                await axios.patch(this.urls.autosave, { ...this.collectFields(), template: this.template });
                this.isDirty = false;
                this.saveStatus = 'saved';
            } catch (error) {
                this.saveStatus = 'error';
                this.saveError = error.response?.data?.message ?? 'Autosave failed.';
            }
        },

        async save() {
            if (! this.urls.save) {
                return;
            }

            this.saveStatus = 'saving';
            this.saveError = null;

            try {
                await axios.put(this.urls.save, {
                    ...this.collectFields(),
                    template: this.template,
                    status: 'published',
                });
                this.isDirty = false;
                this.saveStatus = 'saved';
            } catch (error) {
                this.saveStatus = 'error';
                this.saveError = error.response?.data?.message ?? 'Unable to save cover letter.';
            }
        },

        aiLogUrl(logId) {
            return (this.urls.aiLog ?? '').replace('__ID__', logId);
        },

        guardAiAccess() {
            if (this.hasAiAccess) {
                return true;
            }

            this.promptAiUpgrade();

            return false;
        },

        promptAiUpgrade() {
            this.aiError = 'AI writing assistance is available on Pro plans. Upgrade to unlock Generate.';

            openAiUpgradeModal({
                message: 'AI writing assistance is available on Pro plans. Upgrade to unlock Generate.',
                url: this.urls.subscription ?? '/dashboard/subscription',
            });
        },

        async generateWithAi() {
            if (this.aiLoading || ! this.urls.ai) {
                return;
            }

            // Match CV Builder Improve: show upgrade prompt and skip the API for free plans.
            if (! this.guardAiAccess()) {
                return;
            }

            if (! this.fields.company_name?.trim() || ! this.fields.job_title?.trim()) {
                this.aiError = 'Add a company name and job title first.';
                return;
            }

            this.aiLoading = true;
            this.aiError = null;

            try {
                const { data } = await axios.post(this.urls.ai, {
                    company_name: this.fields.company_name,
                    job_title: this.fields.job_title,
                    job_description: this.jobDescription,
                    tone: this.tone,
                });

                if (data.usage) {
                    this.aiUsage = data.usage;
                }

                let log = data.log;

                if (! log?.id) {
                    throw new Error(data.message ?? 'AI generation failed.');
                }

                if (log.status !== 'completed' && log.status !== 'failed') {
                    log = await this.pollAiLog(log.id);
                }

                if (log?.status === 'failed') {
                    throw new Error(log.error_message ?? 'AI generation failed.');
                }

                this.applyAiResult(log?.response?.cover_letter);
                this.isDirty = true;
                this.lastPreviewHtml = '';
                this.$nextTick(() => {
                    this.applyLocalPreview();
                    this.refreshPreview({ forceFull: true });
                });
                this.scheduleAutosave();
            } catch (error) {
                const validationErrors = error.response?.data?.errors ?? {};
                const firstValidationMessage = Object.values(validationErrors)
                    .flat()
                    .find((message) => typeof message === 'string');

                if (error.response?.status === 403) {
                    this.hasAiAccess = false;
                    this.promptAiUpgrade();
                } else {
                    this.aiError = firstValidationMessage
                        ?? error.response?.data?.message
                        ?? error.message
                        ?? 'AI generation failed.';
                }

                if (error.response?.data?.usage) {
                    this.aiUsage = error.response.data.usage;
                }
            } finally {
                this.aiLoading = false;
            }
        },

        async pollAiLog(logId, attempts = 60) {
            for (let attempt = 0; attempt < attempts; attempt += 1) {
                const { data } = await axios.get(this.aiLogUrl(logId));
                const log = data.log;

                if (log?.status === 'completed' || log?.status === 'failed') {
                    if (data.usage) {
                        this.aiUsage = data.usage;
                    }
                    return log;
                }

                await new Promise((resolve) => setTimeout(resolve, 2000));
            }

            throw new Error('AI request timed out.');
        },

        applyAiResult(result) {
            if (! result) {
                return;
            }

            const map = {
                subject: 'subject',
                greeting: 'greeting',
                introduction: 'introduction',
                body: 'body',
                closing_paragraph: 'closing_paragraph',
                signature: 'signature_name',
            };

            const richTextTargets = new Set(['introduction', 'body', 'company_address']);

            Object.entries(map).forEach(([source, target]) => {
                if (result[source] === undefined || result[source] === null || `${result[source]}`.trim() === '') {
                    return;
                }

                const value = `${result[source]}`;

                this.fields[target] = richTextTargets.has(target)
                    ? prepareEditorHtml(value)
                    : value;
            });

            this.$nextTick(() => {
                window.dispatchEvent(new CustomEvent('cover-letter-ai-applied', {
                    detail: { ...this.fields },
                }));
                this.applyLocalPreview();
            });
        },

        async downloadPdf() {
            if (this.pdfStatus === 'loading' || ! this.urls.pdfDownload) {
                return;
            }

            this.pdfStatus = 'loading';
            this.pdfError = null;

            // Persist current state so the exported PDF matches the preview. The
            // editor content is never cleared, whatever happens below.
            clearTimeout(this.autosaveTimer);

            try {
                await axios.put(this.urls.save, { ...this.collectFields(), template: this.template });
                this.isDirty = false;
                this.saveStatus = 'saved';
            } catch (error) {
                const errors = error.response?.data?.errors ?? {};
                const first = Object.values(errors).flat().find((message) => typeof message === 'string');
                this.pdfStatus = 'error';
                this.pdfError = first
                    ? `Please fix this before downloading: ${first}`
                    : "We couldn't save your latest changes before downloading. Please try again.";

                return;
            }

            try {
                const result = await downloadCoverLetterPdf(this.urls.pdfDownload, `${slugify(this.title) || 'cover-letter'}.pdf`);
                this.pdfStatus = 'idle';

                if (result.needsUserAction) {
                    this.showPdfReady(result.file);
                }
            } catch (error) {
                this.pdfStatus = 'error';
                this.pdfError = error.message;
            }
        },

        retryPdf() {
            this.pdfStatus = 'idle';
            this.pdfError = null;
            this.downloadPdf();
        },
    }));
}

function emptyFields() {
    const data = {};
    CONTENT_FIELDS.forEach((key) => {
        data[key] = '';
    });
    return data;
}

function slugify(value) {
    return `${value ?? ''}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}
