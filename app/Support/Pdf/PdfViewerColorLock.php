<?php

namespace App\Support\Pdf;

/**
 * Mobile PDF viewers (iOS Quick Look / Files, Android Chrome) invert a page whose
 * background is pure white, which recolors icons and text. Desktop viewers do not.
 *
 * The file is generated once on the server for every device. This only moves a
 * pure-white sheet to #fffffe — one channel below white, the same colour on a
 * desktop screen — and leaves every template colour, icon fill and font colour alone.
 */
class PdfViewerColorLock
{
    public static function inject(string $html): string
    {
        if (str_contains($html, 'id="cv-pdf-viewer-color-lock"')) {
            return $html;
        }

        return HtmlHeadInjector::beforeClose($html, self::styleTag($html));
    }

    public static function styleTag(string $html = ''): string
    {
        $variables = $html === '' ? [] : PdfThemeStyleInjector::extractVariables($html);
        $paper = [];

        if (PdfTemplateContext::isCvDocument($html) && self::isPureWhite($variables['--cv-bg'] ?? '')) {
            $paper[] = 'body.cv-pdf-export';
            $paper[] = 'body.cv-pdf-export .cv-page';
        }

        if (self::isLetterDocument($html) && self::isPureWhite($variables['--cl-bg'] ?? '')) {
            $paper[] = 'html';
            $paper[] = 'body';
            $paper[] = '.cl-page';
        }

        $paperRule = $paper === []
            ? ''
            : implode(', ', array_unique($paper)).' { background-color: #fffffe !important; }';

        return <<<HTML
<style id="cv-pdf-viewer-color-lock">
html { color-scheme: light only; }
html, body, .cv-page, .cl-page, .cv-page *, .cl-page *, svg {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
{$paperRule}
</style>
HTML;
    }

    public static function isPureWhite(string $color): bool
    {
        $color = strtolower(preg_replace('/\s+/', '', trim($color)) ?? '');

        return in_array($color, ['#fff', '#ffffff', 'white', 'rgb(255,255,255)'], true);
    }

    private static function isLetterDocument(string $html): bool
    {
        return preg_match('/\sclass=["\'][^"\']*\bcl-page\b/i', $html) === 1;
    }
}
