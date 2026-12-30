import { pool, query } from "./pool.js";
import { hashPassword } from "../utils/crypto.js";

export async function runSeed(): Promise<void> {
  const accounts = [
    { key: "SEED_ADMIN_PASSWORD", name: "Alex Morgan", email: "alex@contentflow.io", role: "admin", avatar: "/images/other/avatar-lg.png", bio: "Lead ContentFlow Editor & Systems Architect" },
    { key: "SEED_EDITOR_PASSWORD", name: "ContentFlow Editor", email: "katen@contentflow.io", role: "editor", avatar: "/images/other/author-sm.png", bio: "ContentFlow editor focused on digital storytelling." }
  ];
  const existing = await query<{ email: string }>("SELECT email FROM users WHERE email=ANY($1::text[])", [accounts.map(({ email }) => email)]);
  const missing = accounts.filter(({ email }) => !existing.rows.some((row) => row.email === email)).map((account) => {
    const password = process.env[account.key];
    if (!password || password.length < 12) throw new Error(`Set ${account.key} with at least 12 characters to create the seed account.`);
    return { ...account, passwordHash: hashPassword(password) };
  });
  for (const account of missing) {
    await query(`INSERT INTO users (name, email, password_hash, role, status, avatar_url, bio)
      VALUES ($1,$2,$3,$4,'active',$5,$6) ON CONFLICT (email) DO NOTHING`,
    [account.name, account.email, account.passwordHash, account.role, account.avatar, account.bio]);
  }

  const authorRes = await query<{ id: number }>("SELECT id FROM users ORDER BY id ASC LIMIT 2");
  const primaryAuthorId = authorRes.rows[0]?.id ?? 1;
  const secondaryAuthorId = authorRes.rows[1]?.id ?? primaryAuthorId;

  const categories = [
    { name: "Inspiration", slug: "inspiration", description: "Creative ideas, editorial workflows, and inspiring stories." },
    { name: "Lifestyle", slug: "lifestyle", description: "Mindful living, productivity, and modern daily habits." },
    { name: "Culture", slug: "culture", description: "Art, media, design, and contemporary culture." },
    { name: "Fashion", slug: "fashion", description: "Style trends, lookbooks, and seasonal guides." },
    { name: "Trending", slug: "trending", description: "Most read stories and viral discussions." },
    { name: "Celebration", slug: "celebration", description: "Events, milestones, and community highlights." }
  ];

  for (const cat of categories) {
    await query(
      `INSERT INTO categories (name, slug, description)
       VALUES ($1, $2, $3)
       ON CONFLICT (slug) DO NOTHING`,
      [cat.name, cat.slug, cat.description]
    );
  }

  const catRes = await query<{ id: number; slug: string }>("SELECT id, slug FROM categories");
  const catMap = new Map(catRes.rows.map((r) => [r.slug, r.id]));

  const tags = ["Trending", "Video", "Featured", "Lifestyle", "Audio", "Travel"];
  for (const t of tags) {
    const slug = t.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    await query(
      `INSERT INTO tags (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING`,
      [t, slug]
    );
  }

  const posts = [
    {
      title: "5 Easy Ways You Can Turn Future Into Success",
      slug: "5-easy-ways-you-can-turn-future-into-success",
      excerpt: "A wonderful serenity has taken possession of my entire soul, like these sweet mornings of spring which I enjoy with my whole heart.",
      content_html: `<p>The European languages are members of the same family. Their separate existence is a myth. For science, music, sport, etc, Europe uses the same vocabulary. The languages only differ in their grammar, their pronunciation and their most common words.</p><h3>Why Long-Term Consistency Matters</h3><p>Everyone realizes why a new common language would be desirable: one could refuse to pay expensive translators. To achieve this, it would be necessary to have uniform grammar, pronunciation and more common words.</p><blockquote><p>Great editorial systems combine human creativity with structured, repeatable publishing workflows.</p></blockquote><p>If several languages coalesce, the grammar of the resulting language is more simple and regular than that of the individual languages.</p>`,
      featured_image: "/images/posts/featured-lg.jpg",
      category_id: catMap.get("inspiration"),
      author_id: secondaryAuthorId,
      status: "published",
      is_featured: true,
      is_editors_pick: false,
      is_trending: true,
      post_format: "standard",
      reading_time: 5,
      faqs: JSON.stringify([
        { question: "How do I build a consistent publishing habit?", answer: "Start with a weekly editorial calendar, batch your research, and review drafts 24 hours before publishing." },
        { question: "What tools help scale content quality?", answer: "Use structured outlines, clear SEO metadata, and automated pre-publish checklists." }
      ]),
      published_at: "2026-11-29T09:00:00Z"
    },
    {
      title: "Easy Ways To Learn Everything About Construction",
      slug: "easy-ways-to-learn-everything-about-construction",
      excerpt: "Far far away, behind the word mountains, far from the countries Vokalia and Consonantia, there live the blind texts.",
      content_html: `<p>Far far away, behind the word mountains, far from the countries Vokalia and Consonantia, there live the blind texts. Separated they live in Bookmarksgrove right at the coast of the Semantics.</p><p>A small river named Duden flows by their place and supplies it with the necessary regelialia.</p>`,
      featured_image: "/images/posts/editor-lg.jpg",
      category_id: catMap.get("lifestyle"),
      author_id: primaryAuthorId,
      status: "published",
      is_featured: false,
      is_editors_pick: true,
      is_trending: false,
      post_format: "standard",
      reading_time: 4,
      faqs: JSON.stringify([]),
      published_at: "2026-11-28T10:30:00Z"
    },
    {
      title: "15 Unheard Ways To Achieve Greater Walker",
      slug: "15-unheard-ways-to-achieve-greater-walker",
      excerpt: "Discover practical techniques to sharpen focus, simplify daily routines, and build momentum in your creative work.",
      content_html: `<p>Walking and deliberate reflection have long been associated with clearer thinking and better writing output.</p><p>Here are fifteen practical ways to turn daily movement into creative fuel.</p>`,
      featured_image: "/images/posts/trending-lg-1.jpg",
      category_id: catMap.get("culture"),
      author_id: secondaryAuthorId,
      status: "published",
      is_featured: false,
      is_editors_pick: true,
      is_trending: true,
      post_format: "video",
      reading_time: 6,
      faqs: JSON.stringify([]),
      published_at: "2026-11-27T08:00:00Z"
    },
    {
      title: "3 Easy Ways To Make Your iPhone Faster",
      slug: "3-easy-ways-to-make-your-iphone-faster",
      excerpt: "Simple maintenance steps and storage optimizations that keep mobile devices responsive without third-party clutter.",
      content_html: `<p>Over time, background refresh tasks and cached media can slow down everyday mobile workflows. Cleaning up unused assets and streamlining notifications restores snappy responsiveness.</p>`,
      featured_image: "/images/posts/post-lg-1.jpg",
      category_id: catMap.get("trending"),
      author_id: primaryAuthorId,
      status: "published",
      is_featured: false,
      is_editors_pick: false,
      is_trending: true,
      post_format: "standard",
      reading_time: 3,
      faqs: JSON.stringify([]),
      published_at: "2026-11-25T14:00:00Z"
    },
    {
      title: "Facts About Business That Will Help You Success",
      slug: "facts-about-business-that-will-help-you-success",
      excerpt: "Understanding audience retention, distribution channels, and sustainable publishing metrics.",
      content_html: `<p>Sustainable media brands focus on owned audiences, fast web performance, and trustworthy editorial voices rather than chasing short-term algorithm spikes.</p>`,
      featured_image: "/images/posts/post-md-1.jpg",
      category_id: catMap.get("inspiration"),
      author_id: secondaryAuthorId,
      status: "published",
      is_featured: false,
      is_editors_pick: true,
      is_trending: true,
      post_format: "audio",
      reading_time: 5,
      faqs: JSON.stringify([]),
      published_at: "2026-11-22T11:00:00Z"
    }
  ];

  for (const p of posts) {
    await query(
      `INSERT INTO posts (
        title, slug, excerpt, content_html, featured_image, category_id, author_id,
        status, is_featured, is_editors_pick, is_trending, post_format, reading_time,
        meta_title, meta_description, faqs, published_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17)
      ON CONFLICT (slug) DO NOTHING`,
      [
        p.title, p.slug, p.excerpt, p.content_html, p.featured_image, p.category_id, p.author_id,
        p.status, p.is_featured, p.is_editors_pick, p.is_trending, p.post_format, p.reading_time,
        `${p.title} | ContentFlow`, p.excerpt, p.faqs, p.published_at
      ]
    );
  }

  const firstPostRes = await query<{ id: number }>("SELECT id FROM posts ORDER BY id ASC LIMIT 1");
  const firstPostId = firstPostRes.rows[0]?.id;
  if (firstPostId) {
    const existingComments = await query("SELECT COUNT(*)::int AS cnt FROM comments");
    if ((existingComments.rows[0]?.cnt as number) === 0) {
      await query(
        `INSERT INTO comments (post_id, author_name, author_email, content, status)
         VALUES
           ($1, 'John Doe', 'john@example.com', 'Maecenas tempus, tellus eget condimentum rhoncus, sem quam semper libero, sit amet adipiscing sem neque sed ipsum.', 'approved'),
           ($1, 'Jane Smith', 'jane@example.com', 'Great insights on building a repeatable editorial workflow!', 'approved'),
           ($1, 'Sam Wilson', 'sam@example.com', 'Looking forward to the next part in this series.', 'pending')`,
        [firstPostId]
      );
    }
  }

  const existingMedia = await query("SELECT COUNT(*)::int AS cnt FROM media");
  if ((existingMedia.rows[0]?.cnt as number) === 0) {
    await query(
      `INSERT INTO media (name, type, folder, size, url, alt_text)
       VALUES
         ('featured-lg.jpg', 'image', 'Posts', '240 KB', '/images/posts/featured-lg.jpg', 'Featured story cover'),
         ('editor-lg.jpg', 'image', 'Posts', '195 KB', '/images/posts/editor-lg.jpg', 'Editor pick cover'),
         ('trending-lg-1.jpg', 'image', 'Posts', '210 KB', '/images/posts/trending-lg-1.jpg', 'Trending story cover'),
         ('logo.svg', 'document', 'Brand', '20 KB', '/images/logo.svg', 'ContentFlow Primary Logo')`
    );
  }

  const defaultSettings = [
    { key: "site_title", value: "ContentFlow — Minimal Blog & Magazine", is_encrypted: false },
    { key: "site_description", value: "ContentFlow editorial publishing platform.", is_encrypted: false },
    { key: "custom_head_code", value: "", is_encrypted: false },
    { key: "seo_robots_index", value: true, is_encrypted: false }
  ];
  for (const s of defaultSettings) {
    await query(
      `INSERT INTO settings (key, value, is_encrypted)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (key) DO NOTHING`,
      [s.key, JSON.stringify(s.value), s.is_encrypted]
    );
  }

  await query(
    `INSERT INTO pages (title, slug, content_html, featured_image, meta_title, meta_description, status)
     VALUES
       ('About', 'about', '<p>Hello, I’m a content writer who is fascinated by content fashion, celebrity and lifestyle. She helps clients bring the right content to the right people.</p><p>A small river named Duden flows by their place and supplies it with the necessary regelialia. It is a paradisematic country, in which roasted parts of sentences fly into your mouth.</p><p>Even the all-powerful Pointing has no control about the blind texts it is an almost unorthographic life. One day however a small line of blind text decided to leave for the far World of Grammar.</p>', '/images/other/about.jpg', 'About | ContentFlow', 'About ContentFlow — our editorial team, mission, and publishing standards.', 'published'),
       ('Contact', 'contact', '<p>Reach out to the ContentFlow editorial team for partnerships, guest articles, or general inquiries.</p>', '', 'Contact | ContentFlow', 'Get in touch with the ContentFlow editorial team.', 'published'),
       ('Privacy Policy', 'privacy-policy', '<p>We respect your privacy and protect any personal information submitted through ContentFlow forms, comments, or newsletter subscriptions.</p>', '', 'Privacy Policy | ContentFlow', 'Read the ContentFlow privacy policy and data protection practices.', 'published'),
       ('Terms & Conditions', 'terms-and-conditions', '<p>By accessing ContentFlow, you agree to comply with our editorial guidelines and terms of service.</p>', '', 'Terms & Conditions | ContentFlow', 'Terms and conditions for using ContentFlow.', 'published')
     ON CONFLICT (slug) DO NOTHING`
  );

  const menuCount = await query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM menus");
  if ((menuCount.rows[0]?.cnt ?? 0) === 0) {
    const hdrMenu = await query<{ id: number }>(
      `INSERT INTO menus (name, description, location, status)
       VALUES ('Header Main Menu', 'Primary top navigation menu', 'header', 'active')
       RETURNING id`
    );
    const hdrId = hdrMenu.rows[0]!.id;
    const homeRow = await query<{ id: number }>(
      `INSERT INTO menu_items (menu_id, sort_order, content_type, label, original_title, url)
       VALUES ($1, 0, 'custom', 'Home', 'Home', '/') RETURNING id`,
      [hdrId]
    );
    const homeId = homeRow.rows[0]!.id;
    await query(
      `INSERT INTO menu_items (menu_id, parent_id, sort_order, content_type, label, original_title, url, content_ref_id)
       VALUES
         ($1, $2, 1, 'custom', 'Magazine', 'Magazine', '/blog', NULL),
         ($1, $2, 2, 'category', 'Inspiration', 'Inspiration', '/category/inspiration', $3),
         ($1, $2, 3, 'category', 'Lifestyle', 'Lifestyle', '/category/lifestyle', $4),
         ($1, NULL, 4, 'category', 'Lifestyle', 'Lifestyle', '/category/lifestyle', $4),
         ($1, NULL, 5, 'category', 'Inspiration', 'Inspiration', '/category/inspiration', $3),
         ($1, NULL, 6, 'page', 'About', 'About', '/about', (SELECT id FROM pages WHERE slug = 'about')),
         ($1, NULL, 7, 'page', 'Contact', 'Contact', '/contact', (SELECT id FROM pages WHERE slug = 'contact'))`,
      [hdrId, homeId, catMap.get("inspiration"), catMap.get("lifestyle")]
    );

    const ftrMenu = await query<{ id: number }>(
      `INSERT INTO menus (name, description, location, status)
       VALUES ('Footer Menu', 'Footer navigation links', 'footer', 'active')
       RETURNING id`
    );
    await query(
      `INSERT INTO menu_items (menu_id, sort_order, content_type, label, original_title, url, content_ref_id)
       VALUES
         ($1, 0, 'page', 'About', 'About', '/about', (SELECT id FROM pages WHERE slug = 'about')),
         ($1, 1, 'page', 'Contact', 'Contact', '/contact', (SELECT id FROM pages WHERE slug = 'contact')),
         ($1, 2, 'category', 'Lifestyle', 'Lifestyle', '/category/lifestyle', $2),
         ($1, 3, 'category', 'Inspiration', 'Inspiration', '/category/inspiration', $3)`,
      [ftrMenu.rows[0]!.id, catMap.get("lifestyle"), catMap.get("inspiration")]
    );
  }

  const formCount = await query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM forms");
  if ((formCount.rows[0]?.cnt ?? 0) === 0) {
    const fRes = await query<{ id: number }>(
      `INSERT INTO forms (form_uid, name, slug, description, status, settings, styling, notifications)
       VALUES (
         'CF-1001',
         'Contact Inquiry Form',
         'contact-inquiry',
         'General editorial & business inquiry form.',
         'published',
         $1::jsonb,
         $2::jsonb,
         $3::jsonb
       ) RETURNING id`,
      [
        JSON.stringify({
          success_message: "Thank you! Your message has been received.",
          redirect_url: "",
          submit_text: "Send Message",
          loading_text: "Sending...",
          duplicate_protection: false,
          honeypot_enabled: true,
          captcha_enabled: false,
          expires_at: "",
          submission_limit: 0,
          ajax_submit: true,
          save_partial: true
        }),
        JSON.stringify({
          formWidth: "100%",
          backgroundColor: "#ffffff",
          padding: "24px",
          borderColor: "#e2e6f3",
          borderWidth: "1px",
          borderRadius: "10px",
          fontSize: "14px",
          fieldSpacing: "16px",
          inputHeight: "40px",
          inputBorderColor: "#d6dcec",
          inputBorderRadius: "8px",
          inputBgColor: "#ffffff",
          inputTextColor: "#141831",
          labelPosition: "top",
          buttonBg: "#2d2be8",
          buttonTextColor: "#ffffff",
          buttonSize: "md",
          buttonAlignment: "left",
          buttonRadius: "8px"
        }),
        JSON.stringify({
          admin_enabled: true,
          admin_emails: "alex@contentflow.io",
          admin_subject: "New inquiry from {full_name}",
          admin_message: "Name: {full_name}\nEmail: {email}\nTopic: {topic}\nMessage: {message}",
          user_enabled: true,
          user_email_field: "email",
          user_subject: "We received your message",
          user_message: "Hi {full_name}, thanks for contacting ContentFlow!",
          reply_to: "alex@contentflow.io"
        })
      ]
    );
    const fid = fRes.rows[0]!.id;
    await query(
      `INSERT INTO form_steps (form_id, step_key, title, description, sort_order)
       VALUES ($1, 'step-1', 'Contact Details', 'Tell us how we can help you.', 0)`,
      [fid]
    );
    await query(
      `INSERT INTO form_fields (form_id, step_key, field_key, type, label, name, placeholder, required, col_span, sort_order, options)
       VALUES
         ($1, 'step-1', 'fld-1', 'full_name', 'Full Name', 'full_name', 'Jane Doe', TRUE, 6, 0, '[]'::jsonb),
         ($1, 'step-1', 'fld-2', 'email', 'Email Address', 'email', 'jane@example.com', TRUE, 6, 1, '[]'::jsonb),
         ($1, 'step-1', 'fld-3', 'select', 'Inquiry Topic', 'topic', 'Select topic', TRUE, 12, 2, '[{"label":"Editorial","value":"editorial","is_default":true},{"label":"Partnership","value":"partnership"},{"label":"Support","value":"support"}]'::jsonb),
         ($1, 'step-1', 'fld-4', 'textarea', 'Message', 'message', 'Write your message...', TRUE, 12, 3, '[]'::jsonb)`,
      [fid]
    );
  }

  console.log("Database seeded successfully.");
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("seed.ts")) {
  runSeed()
    .then(async () => {
      await pool.end();
      process.exit(0);
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}
