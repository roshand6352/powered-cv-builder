<?php

namespace Tests\Feature;

use App\Models\BlogPost;
use App\Support\Seo\Sitemap;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class SitemapTest extends TestCase
{
    public function test_sitemap_lists_public_pages_on_the_configured_domain(): void
    {
        $response = $this->get('/sitemap.xml');

        $response->assertOk();
        $response->assertHeader('Content-Type', 'application/xml; charset=UTF-8');

        $base = Sitemap::baseUrl();

        $response->assertSee($base, false);
        $response->assertSee('<loc>'.$base.'</loc>', false);
        $response->assertSee('<loc>'.$base.'/pricing</loc>', false);
        $response->assertSee('<loc>'.$base.'/templates</loc>', false);
        $response->assertSee('<loc>'.$base.'/blog</loc>', false);
        $response->assertSee('<loc>'.$base.'/privacy-policy</loc>', false);
        $response->assertSee('<loc>'.$base.'/popia-notice</loc>', false);
        $response->assertSee('<loc>'.$base.'/terms</loc>', false);
        $response->assertDontSee('/dashboard', false);
        $response->assertDontSee('/login', false);
        $response->assertDontSee('/cv/download', false);
    }

    public function test_sitemap_includes_only_published_blog_posts(): void
    {
        if (! Schema::hasTable('blog_posts')) {
            $this->markTestSkipped('blog_posts table is not available.');
        }

        $response = $this->get('/sitemap.xml');
        $response->assertOk();

        $published = BlogPost::query()->published()->pluck('slug');
        $drafts = BlogPost::query()->whereNotIn('id', BlogPost::query()->published()->select('id'))->pluck('slug');

        foreach ($published as $slug) {
            $response->assertSee(Sitemap::absolute('/blog/'.$slug), false);
        }

        foreach ($drafts as $slug) {
            $response->assertDontSee('/blog/'.$slug, false);
        }
    }

    public function test_robots_points_at_the_configured_sitemap(): void
    {
        $response = $this->get('/robots.txt');

        $response->assertOk();
        $response->assertHeader('Content-Type', 'text/plain; charset=UTF-8');
        $response->assertSee('Sitemap: '.Sitemap::absolute('/sitemap.xml'), false);
        $response->assertSee('Disallow: /admin', false);
        $response->assertSee('Disallow: /dashboard', false);
        $response->assertDontSee('Disallow: /pricing', false);
    }
}
