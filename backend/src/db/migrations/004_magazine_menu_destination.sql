UPDATE menu_items AS item
SET url = '/blog'
FROM menus AS menu
WHERE item.menu_id = menu.id
  AND menu.name = 'Header Main Menu'
  AND menu.description = 'Primary top navigation menu'
  AND item.content_type = 'custom'
  AND item.label = 'Magazine'
  AND item.original_title = 'Magazine'
  AND item.url = '/'
  AND EXISTS (
    SELECT 1 FROM menu_items AS parent
    WHERE parent.id = item.parent_id AND parent.menu_id = item.menu_id
      AND parent.label = 'Home' AND parent.url = '/'
  );
