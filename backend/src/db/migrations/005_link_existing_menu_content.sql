WITH destinations AS (
  SELECT 'page' AS content_type, id, CASE WHEN slug = 'home' THEN '/' ELSE '/' || slug END AS url FROM pages
  UNION ALL SELECT 'post', id, '/blog/' || slug FROM posts
  UNION ALL SELECT 'category', id, '/category/' || slug FROM categories
  UNION ALL SELECT 'tag', id, '/tag/' || slug FROM tags
)
UPDATE menu_items AS item
SET content_ref_id = destination.id
FROM destinations AS destination
WHERE item.content_ref_id IS NULL
  AND item.content_type = destination.content_type
  AND item.url = destination.url;
