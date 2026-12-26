
    CREATE TABLE posts(id int, title text, slug text, excerpt text, published_at timestamptz,
      updated_at timestamptz default now(), featured boolean default false, pinned boolean default false,
      category_id int, cover_asset_id int, reading_time_minutes int, status text, public_order int,
      content_markdown text,content_html_cache text,pinned_priority int,scheduled_at timestamptz,
      unpublished_at timestamptz,seo_title text,seo_description text,canonical_url text,
      og_title text,og_description text,og_asset_id int,created_by int,updated_by int,
      created_at timestamptz);
    CREATE TABLE categories(id int,name text,slug text,description text,created_at timestamptz,updated_at timestamptz);
    CREATE TABLE tags(id int,name text,slug text,created_at timestamptz,updated_at timestamptz);
    CREATE TABLE post_tags(post_id int,tag_id int);
    INSERT INTO posts(id,title,status,published_at,category_id,pinned) VALUES
      (1,'Visible','published',now()-interval '1 day',1,true),
      (2,'Draft','draft',now()-interval '1 day',null,false),
      (3,'Later','published',now()+interval '1 day',null,false),
      (4,'Recent','published',now()-interval '1 hour',null,false);
    INSERT INTO categories(id,name,slug) VALUES (1,'News','news');
    INSERT INTO tags(id,name,slug) VALUES (1,'Beta','beta'),(2,'Alpha','alpha');
    INSERT INTO post_tags VALUES (1,1),(1,2);

update posts set slug='article-'||id,content_markdown='Public text',created_at=now();
create table blog_settings(key text,value text,updated_at timestamptz);
create table redirects(id uuid,source_path text,target_path text,status_code int,created_at timestamptz,updated_at timestamptz);
create table assets(id uuid,post_id int, public_url text,mime_type text,file_size_bytes int,width int,height int,alt_text text,caption text,created_at timestamptz,updated_at timestamptz);
alter table posts alter column cover_asset_id type uuid using null::uuid, alter column og_asset_id type uuid using null::uuid;
create role outpost_showcase_app login;
create role outpost_showcase_publisher login;
alter table posts alter column id type uuid using ('00000000-0000-4000-8000-'||lpad(id::text,12,'0'))::uuid;
alter table post_tags alter column post_id type uuid using ('00000000-0000-4000-8000-'||lpad(post_id::text,12,'0'))::uuid;
alter table assets alter column post_id type uuid using ('00000000-0000-4000-8000-'||lpad(post_id::text,12,'0'))::uuid;
update tags set created_at=now(),updated_at=now();
update categories set created_at=now(),updated_at=now();
