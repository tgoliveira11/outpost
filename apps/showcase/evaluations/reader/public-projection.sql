-- Public fields only. Invoker mode keeps the reader's existing RLS and views.
CREATE FUNCTION postforge_reader.public_payload() RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
 WITH p AS MATERIALIZED (
 SELECT id,title,slug,excerpt,published_at,updated_at,featured,pinned,
        category_id,cover_asset_id,reading_time_minutes,public_order,
        content_markdown,content_html_cache,canonical_url,seo_title,seo_description,
        og_title,og_description,og_asset_id
 FROM outpost_reader.posts
 ORDER BY public_order, published_at DESC, updated_at DESC,id LIMIT 1001
 ), links AS (
 SELECT DISTINCT pt.post_id,pt.tag_id FROM public.post_tags pt JOIN p ON p.id=pt.post_id
 ), topic AS (
 SELECT t.id,t.name,jsonb_build_object('id',t.id,'name',t.name,'slug',t.slug,
   'createdAt',t.created_at,'updatedAt',t.updated_at) item,
   (SELECT count(*) FROM links l WHERE l.tag_id=t.id) n
 FROM public.tags t WHERE EXISTS(SELECT FROM links l WHERE l.tag_id=t.id)
 ), category AS (
 SELECT c.id,c.name,jsonb_build_object('id',c.id,'name',c.name,'slug',c.slug,
   'description',c.description,'createdAt',c.created_at,'updatedAt',c.updated_at) item,
   (SELECT count(*) FROM p WHERE p.category_id=c.id) n
 FROM public.categories c WHERE EXISTS(SELECT FROM p WHERE p.category_id=c.id)
 ), cards AS (
 SELECT p.id,p.public_order,p.published_at,p.updated_at,jsonb_build_object(
   'post',jsonb_build_object('id',p.id,'title',p.title,'slug',p.slug,'excerpt',p.excerpt,
   'publishedAt',p.published_at,'updatedAt',p.updated_at,'featured',p.featured,
   'pinned',p.pinned,'categoryId',p.category_id,'coverAssetId',p.cover_asset_id,
   'readingTimeMinutes',p.reading_time_minutes),
   'category',c.item,
   'tags',coalesce((SELECT jsonb_agg(t.item ORDER BY t.name,t.id) FROM links l
     JOIN topic t ON t.id=l.tag_id WHERE l.post_id=p.id),'[]'),
   'coverAsset',CASE WHEN a.id IS NOT NULL THEN jsonb_build_object('id',a.id,'postId',a.post_id,
    'publicUrl',a.public_url,'altText',a.alt_text,'width',a.width,'height',a.height) END) item
 FROM p LEFT JOIN category c ON p.category_id=c.id
 LEFT JOIN outpost_reader.assets a ON a.id=p.cover_asset_id AND a.post_id=p.id
 )
 SELECT jsonb_build_object(
 'articles',coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',p.id,'slug',p.slug,'updatedAt',p.updated_at,'contentMarkdown',p.content_markdown,
   'canonicalUrl',p.canonical_url,'seoTitle',p.seo_title,'seoDescription',p.seo_description,
   'ogTitle',p.og_title,'ogDescription',p.og_description,'ogAssetId',p.og_asset_id,
   'htmlDigest',CASE WHEN btrim(p.content_html_cache)<>'' THEN
     encode(sha256(convert_to(p.content_html_cache,'UTF8')),'hex') END,
   'images',CASE WHEN a.id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
     'id',a.id,'publicUrl',a.public_url,'altText',a.alt_text,'width',a.width,'height',a.height)) END
   ) ORDER BY p.id) FROM p LEFT JOIN outpost_reader.assets a ON a.id=p.og_asset_id AND a.post_id=p.id),'[]'),
 'cards',coalesce((SELECT jsonb_agg(item ORDER BY public_order,published_at DESC,updated_at DESC,id) FROM cards),'[]'),
 'tags',coalesce((SELECT jsonb_agg(item || jsonb_build_object('postCount',n) ORDER BY n DESC,name,id) FROM topic),'[]'),
 'categories',coalesce((SELECT jsonb_agg(item || jsonb_build_object('postCount',n) ORDER BY n DESC,name,id) FROM category),'[]'),
 'media','[]'::jsonb,
 'settings',coalesce((SELECT jsonb_agg(jsonb_build_object('key',key,'value',value) ORDER BY key)
 FROM public.blog_settings WHERE key IN ('blogTitle','blogDescription','baseUrl','postsPerPage',
 'rssEnabled','defaultSeoImage','language','locale','authorName','publisherName')),'[]'))::text
$$;
REVOKE ALL ON FUNCTION postforge_reader.public_payload() FROM PUBLIC;
