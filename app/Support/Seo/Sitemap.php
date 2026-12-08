<?php

namespace App\Support\Seo;

use App\Models\BlogPost;
use Illuminate\Support\Facades\Schema;
use Throwable;

class Sitemap
{
    /**
     * Public pages that are meant to be indexed. Authenticated, token, and
     * download routes are omitted because they are not indexable content.
     *
     * @return list<array{path: string, changefreq: string, priority: string}>
     */
    public static function staticPages(): array
    {
        return [
            ['path' => '/', 'changefreq' => 'weekly', 'priority' => '1.0'],
            ['path' => '/templates', 'changefreq' => 'weekly', 'priority' => '0.9'],
            ['path' => '/pricing', 'changefreq' => 'weekly', 'priority' => '0.9'],
            ['path' => '/blog', 'changefreq' => 'daily', 'priority' => '0.8'],
            ['path' => '/about', 'changefreq' => 'monthly', 'priority' => '0.6'],
            ['path' => '/contact', 'changefreq' => 'monthly', 'priority' => '0.6'],
            ['path' => '/privacy-policy', 'changefreq' => 'yearly', 'priority' => '0.3'],
            ['path' => '/popia-notice', 'changefreq' => 'yearly', 'priority' => '0.3'],
            ['path' => '/terms', 'changefreq' => 'yearly', 'priority' => '0.3'],
        ];
    }

    public static function baseUrl(): string
    {
        $configured = rtrim((string) config('app.url'), '/');

        return $configured !== '' ? $configured : rtrim(url('/'), '/');
    }

    public static function absolute(string $path): string
    {
        if ($path === '/' || $path === '') {
            return self::baseUrl();
        }

        return self::baseUrl().'/'.ltrim($path, '/');
    }

    public static function xml(): string
    {
        $urls = [];

        foreach (self::staticPages() as $page) {
            $urls[] = [
                'loc' => self::absolute($page['path']),
                'lastmod' => null,
                'changefreq' => $page['changefreq'],
                'priority' => $page['priority'],
            ];
        }

        foreach (self::publishedPosts() as $post) {
            $urls[] = [
                'loc' => self::absolute('/blog/'.$post->slug),
                'lastmod' => ($post->updated_at ?? $post->published_at)?->toAtomString(),
                'changefreq' => 'weekly',
                'priority' => '0.7',
            ];
        }

        $body = '';

        foreach ($urls as $url) {
            $body .= "  <url>\n";
            $body .= '    <loc>'.self::escape($url['loc'])."</loc>\n";

            if (filled($url['lastmod'])) {
                $body .= '    <lastmod>'.self::escape($url['lastmod'])."</lastmod>\n";
            }

            $body .= '    <changefreq>'.self::escape($url['changefreq'])."</changefreq>\n";
            $body .= '    <priority>'.self::escape($url['priority'])."</priority>\n";
            $body .= "  </url>\n";
        }

        return <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
{$body}</urlset>

XML;
    }

    public static function robots(): string
    {
        $sitemap = self::absolute('/sitemap.xml');

        return <<<TXT
User-agent: *
Disallow: /admin
Disallow: /dashboard
Disallow: /cvs
Disallow: /cv/
Disallow: /cover-letters
Disallow: /subscription
Disallow: /profile
Disallow: /job-match
Disallow: /ai
Disallow: /pdf-exports
Disallow: /linkedin-pdf-import
Disallow: /clear
Disallow: /login
Disallow: /register
Disallow: /forgot-password
Disallow: /reset-password
Disallow: /verify-email
Disallow: /confirm-password
Disallow: /auth/

Sitemap: {$sitemap}

TXT;
    }

    /**
     * Published posts only. Missing tables or a database that is not ready
     * must not take the static sitemap down.
     *
     * @return \Illuminate\Support\Collection<int, BlogPost>
     */
    private static function publishedPosts()
    {
        try {
            if (! Schema::hasTable('blog_posts')) {
                return collect();
            }

            return BlogPost::query()
                ->published()
                ->orderByDesc('published_at')
                ->get(['slug', 'published_at', 'updated_at']);
        } catch (Throwable) {
            return collect();
        }
    }

    private static function escape(string $value): string
    {
        return htmlspecialchars($value, ENT_XML1 | ENT_QUOTES, 'UTF-8');
    }
}
