-- ============================================================================
-- PriceLister Omniverse — Community Module Schema (Firebase Auth + Supabase)
-- Target Supabase Project: https://awnceblflvzvztgrnoxf.supabase.co
-- Auth Provider: Firebase Authentication (Project ID: pricelister-service)
--
-- Setup:
--   1. Supabase Dashboard -> Authentication -> Third-Party Auth -> Add Firebase
--      Project ID: pricelister-service
--   2. Run this entire file in Supabase SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Auto-upgrade guard: if legacy pre-Firebase UUID community tables exist,
-- replace them cleanly with Firebase-UID (TEXT) schema; otherwise preserve all data.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'community_members'
          AND column_name = 'user_id'
          AND data_type = 'uuid'
    ) THEN
        DROP TABLE IF EXISTS
            public.community_user_blocks,
            public.community_messages,
            public.community_conversation_members,
            public.community_conversations,
            public.community_notifications,
            public.community_restrictions,
            public.community_moderation_actions,
            public.community_reports,
            public.community_bookmarks,
            public.community_reactions,
            public.community_comments,
            public.community_discussion_media,
            public.community_discussions,
            public.community_rule_acceptances,
            public.community_rules,
            public.community_categories,
            public.community_members,
            public.community_rate_limits,
            public.community_settings
        CASCADE;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 0. FIREBASE JWT IDENTITY HELPERS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.community_auth_uid()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT NULLIF(trim(COALESCE(
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub',
        auth.uid()::text,
        ''
    )), '');
$$;

CREATE OR REPLACE FUNCTION public.community_auth_email()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT lower(trim(COALESCE(
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email',
        ''
    )));
$$;

-- ----------------------------------------------------------------------------
-- 1. RATE LIMITING HELPER (Anti-Spam / Abuse Protection)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    hits INT NOT NULL DEFAULT 0,
    window_start TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.community_check_rate_limit(
    p_key TEXT,
    p_max_hits INT,
    p_window_seconds INT
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_row public.community_rate_limits%ROWTYPE;
BEGIN
    SELECT * INTO v_row FROM public.community_rate_limits WHERE bucket_key = p_key FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO public.community_rate_limits (bucket_key, hits, window_start)
        VALUES (p_key, 1, v_now)
        ON CONFLICT (bucket_key) DO NOTHING;
        RETURN;
    END IF;

    IF v_now - v_row.window_start > make_interval(secs => GREATEST(1, p_window_seconds)) THEN
        UPDATE public.community_rate_limits SET hits = 1, window_start = v_now WHERE bucket_key = p_key;
        RETURN;
    END IF;

    IF v_row.hits + 1 > GREATEST(1, p_max_hits) THEN
        RAISE EXCEPTION 'Rate limit exceeded. Please wait before trying again.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.community_rate_limits SET hits = v_row.hits + 1 WHERE bucket_key = p_key;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. COMMUNITY MEMBERS & ROLES (Firebase UID = TEXT)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_members (
    user_id TEXT PRIMARY KEY,
    email TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL DEFAULT 'Member' CHECK (char_length(trim(display_name)) BETWEEN 1 AND 80),
    avatar_url TEXT DEFAULT '',
    bio TEXT NOT NULL DEFAULT '' CHECK (char_length(bio) <= 300),
    role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('MEMBER', 'MODERATOR', 'ADMIN')),
    membership_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (membership_status IN ('ACTIVE', 'RESTRICTED', 'SUSPENDED', 'BANNED')),
    restricted_until TIMESTAMPTZ,
    is_public_profile BOOLEAN NOT NULL DEFAULT TRUE,
    show_activity BOOLEAN NOT NULL DEFAULT TRUE,
    posts_count INT NOT NULL DEFAULT 0,
    comments_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.community_members ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_comm_members_role ON public.community_members(role);
CREATE INDEX IF NOT EXISTS idx_comm_members_public ON public.community_members(is_public_profile, display_name);

-- ----------------------------------------------------------------------------
-- 3. VERSIONED COMMUNITY RULES & MANDATORY ACCEPTANCE
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version INT NOT NULL UNIQUE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 3 AND 160),
    content TEXT NOT NULL CHECK (char_length(trim(content)) >= 10),
    is_mandatory BOOLEAN NOT NULL DEFAULT TRUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    published_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_rule_acceptances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    rule_version INT NOT NULL REFERENCES public.community_rules(version) ON DELETE CASCADE,
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, rule_version)
);
CREATE INDEX IF NOT EXISTS idx_comm_rule_acc_user ON public.community_rule_acceptances(user_id, rule_version DESC);

-- ----------------------------------------------------------------------------
-- 4. CATEGORIES, DISCUSSIONS, MEDIA, COMMENTS, REACTIONS, BOOKMARKS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 60),
    description TEXT NOT NULL DEFAULT '',
    sort_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_discussions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    category_id UUID REFERENCES public.community_categories(id) ON DELETE SET NULL,
    post_type TEXT NOT NULL DEFAULT 'discussion' CHECK (post_type IN ('discussion', 'question', 'announcement', 'idea', 'support')),
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 3 AND 180),
    body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 5 AND 15000),
    tags TEXT[] NOT NULL DEFAULT '{}',
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    is_answered BOOLEAN NOT NULL DEFAULT FALSE,
    accepted_comment_id UUID,
    likes_count INT NOT NULL DEFAULT 0,
    comments_count INT NOT NULL DEFAULT 0,
    is_seeded BOOLEAN NOT NULL DEFAULT FALSE,
    seed_key TEXT UNIQUE,
    content_source TEXT NOT NULL DEFAULT 'user' CHECK (content_source IN ('user', 'system')),
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.community_discussions ADD COLUMN IF NOT EXISTS is_seeded BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.community_discussions ADD COLUMN IF NOT EXISTS seed_key TEXT UNIQUE;
ALTER TABLE public.community_discussions ADD COLUMN IF NOT EXISTS content_source TEXT NOT NULL DEFAULT 'user';
ALTER TABLE public.community_discussions ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_comm_disc_feed ON public.community_discussions(is_pinned DESC, created_at DESC) WHERE deleted_at IS NULL AND is_archived = FALSE;
CREATE INDEX IF NOT EXISTS idx_comm_disc_type ON public.community_discussions(post_type, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_comm_disc_cat ON public.community_discussions(category_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_comm_disc_author ON public.community_discussions(author_id, created_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.community_discussion_media (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    discussion_id UUID NOT NULL REFERENCES public.community_discussions(id) ON DELETE CASCADE,
    uploader_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    bytes_size BIGINT NOT NULL CHECK (bytes_size > 0 AND bytes_size <= 2097152),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_comm_media_disc ON public.community_discussion_media(discussion_id);

CREATE TABLE IF NOT EXISTS public.community_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    discussion_id UUID NOT NULL REFERENCES public.community_discussions(id) ON DELETE CASCADE,
    parent_id UUID REFERENCES public.community_comments(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 5000),
    is_accepted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_comm_comments_disc ON public.community_comments(discussion_id, created_at ASC) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.community_reactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    discussion_id UUID NOT NULL REFERENCES public.community_discussions(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    reaction_type TEXT NOT NULL DEFAULT 'helpful' CHECK (reaction_type IN ('helpful', 'insightful', 'support')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (discussion_id, user_id, reaction_type)
);

CREATE TABLE IF NOT EXISTS public.community_bookmarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    discussion_id UUID NOT NULL REFERENCES public.community_discussions(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (discussion_id, user_id)
);

-- ----------------------------------------------------------------------------
-- 5. MODERATION, REPORTS, RESTRICTIONS & NOTIFICATIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('discussion', 'comment', 'member', 'message')),
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 3 AND 160),
    details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000),
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED', 'DISMISSED')),
    reviewed_by TEXT REFERENCES public.community_members(user_id) ON DELETE SET NULL,
    resolution_note TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_comm_reports_status ON public.community_reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.community_moderation_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    action TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    duration_minutes INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_restrictions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    restriction_type TEXT NOT NULL CHECK (restriction_type IN ('RESTRICTED', 'SUSPENDED', 'BANNED')),
    reason TEXT NOT NULL,
    expires_at TIMESTAMPTZ,
    appeal_text TEXT DEFAULT '',
    appeal_status TEXT NOT NULL DEFAULT 'NONE' CHECK (appeal_status IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED')),
    created_by TEXT REFERENCES public.community_members(user_id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_comm_restr_user ON public.community_restrictions(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.community_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    link_id TEXT DEFAULT '',
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_comm_notif_user ON public.community_notifications(user_id, is_read, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. PRIVATE MESSAGING (1-to-1) & USER BLOCKS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_conversation_members (
    conversation_id UUID NOT NULL REFERENCES public.community_conversations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (conversation_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.community_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.community_conversations(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_comm_msgs_conv ON public.community_messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.community_user_blocks (
    blocker_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    blocked_id TEXT NOT NULL REFERENCES public.community_members(user_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS public.community_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 7. SEED SYSTEM IDENTITY, DEFAULT CATEGORIES, RULES & 12 SAMPLE DISCUSSIONS
-- ----------------------------------------------------------------------------
INSERT INTO public.community_settings (setting_key, setting_value)
VALUES ('content_mode', jsonb_build_object('mode', 'DEMO'))
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO public.community_members (user_id, email, display_name, role, membership_status, is_public_profile, show_activity)
VALUES ('system_community_team', 'community@pricelister.com', 'Price Lister Community Team', 'ADMIN', 'ACTIVE', FALSE, FALSE)
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.community_categories (slug, name, description, sort_order) VALUES
    ('general', 'General Discussion', 'Store operations, workflows, and merchant peer discussions', 1),
    ('questions-answers', 'Questions & Answers', 'Ask questions and share verified solutions with the community', 2),
    ('announcements', 'Announcements', 'Official updates, guidelines, and platform notices', 3),
    ('feature-ideas', 'Product & Feature Feedback', 'Share suggestions, feature requests, and workflow ideas', 4),
    ('tips-tutorials', 'Tips & Tutorials', 'Guides, keyboard shortcuts, and helpful operational workflows', 5),
    ('help-support', 'Help & Support', 'Troubleshooting, getting started, and issue reporting', 6),
    ('news-updates', 'News & Updates', 'Release highlights and ecosystem news across platforms', 7),
    ('community-showcase', 'Community Showcase', 'Share your store setup, workflows, and wins', 8)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.community_rules (version, title, content, is_mandatory, is_active) VALUES
    (1, 'Price Lister Community Guidelines v1.0',
     E'1. Respectful & Constructive Conduct: Treat fellow store owners, operators, and team members with professionalism.\n2. Protect Confidential Business Data: Never post customer phone numbers, private invoices, API keys, or sensitive credentials.\n3. No Spam or Self-Promotion: Keep discussions focused on Price Lister workflows, retail/wholesale operations, and support.\n4. Accurate Q&A & Bug Reports: Share clear steps, platform details (Android, Desktop, Web, iOS), and helpful context.\n5. Moderation & Enforcement: Violations may result in content removal, temporary restriction, or community suspension.',
     TRUE, TRUE)
ON CONFLICT (version) DO NOTHING;

DO $$
DECLARE
    v_cat_gen UUID := (SELECT id FROM public.community_categories WHERE slug = 'general' LIMIT 1);
    v_cat_qa UUID := (SELECT id FROM public.community_categories WHERE slug = 'questions-answers' LIMIT 1);
    v_cat_ann UUID := (SELECT id FROM public.community_categories WHERE slug = 'announcements' LIMIT 1);
    v_cat_fb UUID := (SELECT id FROM public.community_categories WHERE slug = 'feature-ideas' LIMIT 1);
    v_cat_tips UUID := (SELECT id FROM public.community_categories WHERE slug = 'tips-tutorials' LIMIT 1);
    v_cat_sup UUID := (SELECT id FROM public.community_categories WHERE slug = 'help-support' LIMIT 1);
BEGIN
    INSERT INTO public.community_discussions (author_id, category_id, post_type, title, body, is_pinned, is_seeded, seed_key, content_source)
    VALUES
        ('system_community_team', v_cat_ann, 'announcement', 'Welcome to Our Community!',
         'Welcome! This is our official community space where members can communicate, exchange ideas, ask questions, share experiences, and help each other. Please read our Community Guidelines before participating. We look forward to building a helpful and respectful community together.',
         TRUE, TRUE, 'post_01_welcome', 'system'),
        ('system_community_team', v_cat_gen, 'discussion', 'Let''s Get to Know Each Other!',
         'Introduce yourself to the community. Tell us a little about your interests, what brings you here, and what you hope to learn or contribute.',
         FALSE, TRUE, 'post_02_introduce', 'system'),
        ('system_community_team', v_cat_fb, 'idea', 'What Would You Like to See Improved?',
         'We value your feedback. Share your suggestions, feature requests, and ideas that could improve your experience with our platform.',
         FALSE, TRUE, 'post_03_feedback', 'system'),
        ('system_community_team', v_cat_sup, 'support', 'Need Help Getting Started?',
         'New here? Ask your questions about using the platform. Experienced members can share helpful tips and guide newcomers.',
         FALSE, TRUE, 'post_04_getting_started', 'system'),
        ('system_community_team', v_cat_gen, 'discussion', 'Share Your Experience With the Community',
         'Have you discovered something useful recently? Share your experience, recommendations, or lessons learned.',
         FALSE, TRUE, 'post_05_experience', 'system'),
        ('system_community_team', v_cat_qa, 'question', 'Ask Your Questions Here',
         'Have a question? Start a discussion and provide enough detail so other members can understand and help you.',
         FALSE, TRUE, 'post_06_qa', 'system'),
        ('system_community_team', v_cat_tips, 'discussion', 'Share Your Best Tips and Tutorials',
         'Share useful guides, workflows, shortcuts, and tutorials that could help other members.',
         FALSE, TRUE, 'post_07_tips', 'system'),
        ('system_community_team', v_cat_fb, 'idea', 'Help Us Build a Better Community',
         'What features, discussion categories, or community improvements would make this space more useful?',
         FALSE, TRUE, 'post_08_improve', 'system'),
        ('system_community_team', v_cat_tips, 'discussion', 'Share Useful Resources',
         'Found a useful article, learning resource, or tool? Share it with a short explanation of why other members might find it valuable.',
         FALSE, TRUE, 'post_09_resources', 'system'),
        ('system_community_team', v_cat_ann, 'announcement', 'Please Review Our Community Guidelines',
         'Please review our community rules before creating discussions or interacting with other members. Respectful communication and constructive participation are expected.',
         TRUE, TRUE, 'post_10_guidelines', 'system'),
        ('system_community_team', v_cat_sup, 'support', 'How to Report a Problem or Issue',
         'If you encounter inappropriate content, suspicious activity, or a technical issue, use the appropriate reporting feature so our team can review it.',
         FALSE, TRUE, 'post_11_report', 'system'),
        ('system_community_team', v_cat_gen, 'discussion', 'What Are You Working on This Week?',
         'Share your current projects, goals, or something interesting you''re learning. Let''s inspire each other.',
         FALSE, TRUE, 'post_12_weekly', 'system')
    ON CONFLICT (seed_key) DO NOTHING;
END $$;

-- ----------------------------------------------------------------------------
-- 8. AUTHORIZATION HELPERS & SERVER-ENFORCED RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.community_caller_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT role FROM public.community_members WHERE user_id = public.community_auth_uid()), 'MEMBER');
$$;

CREATE OR REPLACE FUNCTION public.community_assert_can_participate()
RETURNS public.community_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_mem public.community_members%ROWTYPE;
    v_latest_ver INT;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Sign in required.' USING ERRCODE = '28000'; END IF;
    SELECT * INTO v_mem FROM public.community_members WHERE user_id = v_uid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Community profile not initialized.' USING ERRCODE = 'P0002'; END IF;

    IF v_mem.membership_status = 'BANNED' THEN
        RAISE EXCEPTION 'Your community access is permanently banned.' USING ERRCODE = '42501';
    ELSIF v_mem.membership_status = 'SUSPENDED' THEN
        RAISE EXCEPTION 'Your community account is currently suspended.' USING ERRCODE = '42501';
    ELSIF v_mem.membership_status = 'RESTRICTED' THEN
        IF v_mem.restricted_until IS NOT NULL AND v_mem.restricted_until <= NOW() THEN
            UPDATE public.community_members SET membership_status = 'ACTIVE', restricted_until = NULL, updated_at = NOW() WHERE user_id = v_uid RETURNING * INTO v_mem;
        ELSE
            RAISE EXCEPTION 'Your community posting privileges are temporarily restricted.' USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT MAX(version) INTO v_latest_ver FROM public.community_rules WHERE is_active = TRUE AND is_mandatory = TRUE;
    IF v_latest_ver IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.community_rule_acceptances WHERE user_id = v_uid AND rule_version = v_latest_ver
    ) THEN
        RAISE EXCEPTION 'You must accept the latest Community Guidelines (v%) before participating.', v_latest_ver USING ERRCODE = '42501';
    END IF;

    RETURN v_mem;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_ensure_community_member(
    p_display_name TEXT DEFAULT NULL,
    p_avatar_url TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_email TEXT := public.community_auth_email();
    v_name TEXT;
    v_mem public.community_members%ROWTYPE;
    v_latest_rule RECORD;
    v_accepted BOOLEAN := TRUE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required (Firebase JWT missing).' USING ERRCODE = '28000'; END IF;
    v_name := COALESCE(NULLIF(trim(COALESCE(p_display_name, '')), ''), NULLIF(split_part(COALESCE(v_email, ''), '@', 1), ''), 'Member');

    INSERT INTO public.community_members (user_id, email, display_name, avatar_url)
    VALUES (v_uid, v_email, left(v_name, 80), COALESCE(p_avatar_url, ''))
    ON CONFLICT (user_id) DO UPDATE
        SET email = CASE WHEN v_email <> '' THEN v_email ELSE public.community_members.email END,
            display_name = CASE WHEN public.community_members.display_name = 'Member' AND v_name <> 'Member' THEN left(v_name, 80) ELSE public.community_members.display_name END,
            avatar_url = CASE WHEN COALESCE(p_avatar_url, '') <> '' THEN p_avatar_url ELSE public.community_members.avatar_url END,
            updated_at = NOW()
    RETURNING * INTO v_mem;

    SELECT * INTO v_latest_rule FROM public.community_rules WHERE is_active = TRUE AND is_mandatory = TRUE ORDER BY version DESC LIMIT 1;
    IF FOUND THEN
        v_accepted := EXISTS (SELECT 1 FROM public.community_rule_acceptances WHERE user_id = v_uid AND rule_version = v_latest_rule.version);
    END IF;

    RETURN jsonb_build_object(
        'member', to_jsonb(v_mem),
        'latestRule', to_jsonb(v_latest_rule),
        'hasAcceptedLatestRule', v_accepted
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_accept_community_rule(p_version INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.community_rules WHERE version = p_version AND is_active = TRUE) THEN
        RAISE EXCEPTION 'Rule version % not found.', p_version;
    END IF;
    INSERT INTO public.community_rule_acceptances (user_id, rule_version)
    VALUES (v_uid, p_version)
    ON CONFLICT (user_id, rule_version) DO NOTHING;
    RETURN jsonb_build_object('accepted', TRUE, 'version', p_version);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_create_discussion(
    p_category_id UUID,
    p_post_type TEXT,
    p_title TEXT,
    p_body TEXT,
    p_tags TEXT[] DEFAULT '{}',
    p_is_pinned BOOLEAN DEFAULT FALSE
) RETURNS public.community_discussions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_mem public.community_members%ROWTYPE;
    v_type TEXT := lower(trim(COALESCE(p_post_type, 'discussion')));
    v_row public.community_discussions%ROWTYPE;
BEGIN
    v_mem := public.community_assert_can_participate();
    PERFORM public.community_check_rate_limit('post:' || v_mem.user_id, 10, 300);

    IF v_type NOT IN ('discussion', 'question', 'announcement', 'idea', 'support') THEN
        RAISE EXCEPTION 'Invalid post type.';
    END IF;
    IF v_type = 'announcement' AND v_mem.role <> 'ADMIN' THEN
        RAISE EXCEPTION 'Only Admins can publish official announcements.' USING ERRCODE = '42501';
    END IF;
    IF p_category_id IS NOT NULL AND v_mem.role <> 'ADMIN' AND EXISTS (
        SELECT 1 FROM public.community_categories c
        WHERE c.id = p_category_id AND c.slug IN ('announcements', 'community-showcase')
    ) THEN
        RAISE EXCEPTION 'Only Admins/Developers can post in Announcements or Community Showcase.' USING ERRCODE = '42501';
    END IF;
    IF COALESCE(p_is_pinned, FALSE) AND v_mem.role NOT IN ('ADMIN', 'MODERATOR') THEN
        RAISE EXCEPTION 'Only Moderators or Admins can pin discussions.' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.community_discussions (author_id, category_id, post_type, title, body, tags, is_pinned)
    VALUES (v_mem.user_id, p_category_id, v_type, trim(p_title), trim(p_body), COALESCE(p_tags, '{}'), COALESCE(p_is_pinned, FALSE))
    RETURNING * INTO v_row;

    UPDATE public.community_members SET posts_count = posts_count + 1, updated_at = NOW() WHERE user_id = v_mem.user_id;
    RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_create_comment(
    p_discussion_id UUID,
    p_parent_id UUID DEFAULT NULL,
    p_body TEXT DEFAULT ''
) RETURNS public.community_comments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_mem public.community_members%ROWTYPE;
    v_disc public.community_discussions%ROWTYPE;
    v_row public.community_comments%ROWTYPE;
BEGIN
    v_mem := public.community_assert_can_participate();
    PERFORM public.community_check_rate_limit('comment:' || v_mem.user_id, 25, 300);

    SELECT * INTO v_disc FROM public.community_discussions WHERE id = p_discussion_id AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Discussion not found.'; END IF;
    IF v_disc.is_locked AND v_mem.role NOT IN ('ADMIN', 'MODERATOR') THEN
        RAISE EXCEPTION 'This discussion is locked.' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.community_comments (discussion_id, parent_id, author_id, body)
    VALUES (p_discussion_id, p_parent_id, v_mem.user_id, trim(p_body))
    RETURNING * INTO v_row;

    UPDATE public.community_discussions SET comments_count = comments_count + 1, updated_at = NOW() WHERE id = p_discussion_id;
    UPDATE public.community_members SET comments_count = comments_count + 1, updated_at = NOW() WHERE user_id = v_mem.user_id;

    IF v_disc.author_id <> v_mem.user_id THEN
        INSERT INTO public.community_notifications (user_id, type, title, body, link_id)
        VALUES (v_disc.author_id, 'COMMENT', v_mem.display_name || ' replied to "' || left(v_disc.title, 60) || '"', left(trim(p_body), 140), p_discussion_id::text);
    END IF;

    RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_toggle_reaction(p_discussion_id UUID, p_reaction_type TEXT DEFAULT 'helpful')
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_mem public.community_members%ROWTYPE;
    v_exists BOOLEAN;
    v_count INT;
BEGIN
    v_mem := public.community_assert_can_participate();
    SELECT EXISTS (
        SELECT 1 FROM public.community_reactions WHERE discussion_id = p_discussion_id AND user_id = v_mem.user_id AND reaction_type = p_reaction_type
    ) INTO v_exists;

    IF v_exists THEN
        DELETE FROM public.community_reactions WHERE discussion_id = p_discussion_id AND user_id = v_mem.user_id AND reaction_type = p_reaction_type;
    ELSE
        INSERT INTO public.community_reactions (discussion_id, user_id, reaction_type) VALUES (p_discussion_id, v_mem.user_id, p_reaction_type);
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.community_reactions WHERE discussion_id = p_discussion_id;
    UPDATE public.community_discussions SET likes_count = v_count WHERE id = p_discussion_id;
    RETURN jsonb_build_object('active', NOT v_exists, 'count', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_toggle_bookmark(p_discussion_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_exists BOOLEAN;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
    SELECT EXISTS (SELECT 1 FROM public.community_bookmarks WHERE discussion_id = p_discussion_id AND user_id = v_uid) INTO v_exists;
    IF v_exists THEN
        DELETE FROM public.community_bookmarks WHERE discussion_id = p_discussion_id AND user_id = v_uid;
    ELSE
        INSERT INTO public.community_bookmarks (discussion_id, user_id) VALUES (p_discussion_id, v_uid);
    END IF;
    RETURN jsonb_build_object('bookmarked', NOT v_exists);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_accept_answer(p_discussion_id UUID, p_comment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_role TEXT := public.community_caller_role();
    v_disc public.community_discussions%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
    SELECT * INTO v_disc FROM public.community_discussions WHERE id = p_discussion_id AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Question not found.'; END IF;
    IF v_disc.author_id <> v_uid AND v_role NOT IN ('ADMIN', 'MODERATOR') THEN
        RAISE EXCEPTION 'Only the question author or a moderator can accept an answer.' USING ERRCODE = '42501';
    END IF;

    UPDATE public.community_comments SET is_accepted = FALSE WHERE discussion_id = p_discussion_id;
    UPDATE public.community_comments SET is_accepted = TRUE WHERE id = p_comment_id AND discussion_id = p_discussion_id;
    UPDATE public.community_discussions SET is_answered = TRUE, accepted_comment_id = p_comment_id, updated_at = NOW() WHERE id = p_discussion_id;
    RETURN jsonb_build_object('accepted', TRUE, 'commentId', p_comment_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_submit_report(
    p_target_type TEXT,
    p_target_id TEXT,
    p_reason TEXT,
    p_details TEXT DEFAULT ''
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_id UUID;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
    PERFORM public.community_check_rate_limit('report:' || v_uid, 10, 600);
    INSERT INTO public.community_reports (reporter_id, target_type, target_id, reason, details)
    VALUES (v_uid, p_target_type, p_target_id, trim(p_reason), trim(COALESCE(p_details, '')))
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_moderate_content(
    p_action TEXT,
    p_target_type TEXT,
    p_target_id TEXT,
    p_reason TEXT DEFAULT '',
    p_report_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_role TEXT := public.community_caller_role();
BEGIN
    IF v_uid IS NULL OR v_role NOT IN ('ADMIN', 'MODERATOR') THEN
        RAISE EXCEPTION 'Moderator or Admin privileges required.' USING ERRCODE = '42501';
    END IF;

    IF p_action = 'REMOVE' AND p_target_type = 'discussion' THEN
        UPDATE public.community_discussions SET deleted_at = NOW() WHERE id = p_target_id::UUID;
    ELSIF p_action = 'REMOVE' AND p_target_type = 'comment' THEN
        UPDATE public.community_comments SET deleted_at = NOW() WHERE id = p_target_id::UUID;
    ELSIF p_action = 'LOCK' AND p_target_type = 'discussion' THEN
        UPDATE public.community_discussions SET is_locked = TRUE WHERE id = p_target_id::UUID;
    ELSIF p_action = 'UNLOCK' AND p_target_type = 'discussion' THEN
        UPDATE public.community_discussions SET is_locked = FALSE WHERE id = p_target_id::UUID;
    ELSIF p_action = 'PIN' AND p_target_type = 'discussion' THEN
        UPDATE public.community_discussions SET is_pinned = TRUE WHERE id = p_target_id::UUID;
    ELSIF p_action = 'UNPIN' AND p_target_type = 'discussion' THEN
        UPDATE public.community_discussions SET is_pinned = FALSE WHERE id = p_target_id::UUID;
    END IF;

    IF p_report_id IS NOT NULL THEN
        UPDATE public.community_reports SET status = CASE WHEN p_action = 'DISMISS' THEN 'DISMISSED' ELSE 'RESOLVED' END, reviewed_by = v_uid, resolution_note = COALESCE(p_reason, ''), resolved_at = NOW()
        WHERE id = p_report_id;
    END IF;

    INSERT INTO public.community_moderation_actions (actor_id, target_type, target_id, action, reason)
    VALUES (v_uid, p_target_type, p_target_id, p_action, COALESCE(p_reason, ''));

    RETURN jsonb_build_object('ok', TRUE, 'action', p_action);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_moderate_member(
    p_target_user_id TEXT,
    p_status TEXT,
    p_reason TEXT,
    p_duration_hours INT DEFAULT NULL,
    p_new_role TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_role TEXT := public.community_caller_role();
    v_until TIMESTAMPTZ := NULL;
BEGIN
    IF v_uid IS NULL OR v_role NOT IN ('ADMIN', 'MODERATOR') THEN
        RAISE EXCEPTION 'Moderator or Admin privileges required.' USING ERRCODE = '42501';
    END IF;
    IF p_new_role IS NOT NULL AND v_role <> 'ADMIN' THEN
        RAISE EXCEPTION 'Only Admins can change member roles.' USING ERRCODE = '42501';
    END IF;
    IF p_status IN ('SUSPENDED', 'BANNED') AND v_role <> 'ADMIN' THEN
        RAISE EXCEPTION 'Only Admins can suspend or ban members.' USING ERRCODE = '42501';
    END IF;
    IF p_duration_hours IS NOT NULL AND p_duration_hours > 0 THEN
        v_until := NOW() + make_interval(hours => p_duration_hours);
    END IF;

    UPDATE public.community_members
    SET membership_status = COALESCE(NULLIF(p_status, ''), membership_status),
        restricted_until = v_until,
        role = COALESCE(NULLIF(p_new_role, ''), role),
        updated_at = NOW()
    WHERE user_id = p_target_user_id;

    IF p_status IN ('RESTRICTED', 'SUSPENDED', 'BANNED') THEN
        INSERT INTO public.community_restrictions (user_id, restriction_type, reason, expires_at, created_by)
        VALUES (p_target_user_id, p_status, trim(p_reason), v_until, v_uid);
    END IF;

    INSERT INTO public.community_moderation_actions (actor_id, target_type, target_id, action, reason, duration_minutes)
    VALUES (v_uid, 'member', p_target_user_id, COALESCE(p_new_role, p_status), trim(p_reason), COALESCE(p_duration_hours, 0) * 60);

    RETURN jsonb_build_object('ok', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_publish_community_rule(p_title TEXT, p_content TEXT, p_is_mandatory BOOLEAN DEFAULT TRUE)
RETURNS public.community_rules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_next_ver INT;
    v_row public.community_rules%ROWTYPE;
BEGIN
    IF v_uid IS NULL OR public.community_caller_role() <> 'ADMIN' THEN
        RAISE EXCEPTION 'Only Admins can publish community rules.' USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(MAX(version), 0) + 1 INTO v_next_ver FROM public.community_rules;
    INSERT INTO public.community_rules (version, title, content, is_mandatory, is_active, published_by)
    VALUES (v_next_ver, trim(p_title), trim(p_content), COALESCE(p_is_mandatory, TRUE), TRUE, v_uid)
    RETURNING * INTO v_row;
    RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_start_or_get_dm(p_other_user_id TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_mem public.community_members%ROWTYPE;
    v_conv_id UUID;
BEGIN
    v_mem := public.community_assert_can_participate();
    IF p_other_user_id = v_mem.user_id THEN RAISE EXCEPTION 'Cannot message yourself.'; END IF;
    IF EXISTS (
        SELECT 1 FROM public.community_user_blocks
        WHERE (blocker_id = v_mem.user_id AND blocked_id = p_other_user_id)
           OR (blocker_id = p_other_user_id AND blocked_id = v_mem.user_id)
    ) THEN
        RAISE EXCEPTION 'Direct messaging is blocked between these accounts.' USING ERRCODE = '42501';
    END IF;

    SELECT cm1.conversation_id INTO v_conv_id
    FROM public.community_conversation_members cm1
    JOIN public.community_conversation_members cm2 ON cm1.conversation_id = cm2.conversation_id
    WHERE cm1.user_id = v_mem.user_id AND cm2.user_id = p_other_user_id
    LIMIT 1;

    IF v_conv_id IS NULL THEN
        INSERT INTO public.community_conversations DEFAULT VALUES RETURNING id INTO v_conv_id;
        INSERT INTO public.community_conversation_members (conversation_id, user_id)
        VALUES (v_conv_id, v_mem.user_id), (v_conv_id, p_other_user_id);
    END IF;
    RETURN v_conv_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_send_dm(p_conversation_id UUID, p_body TEXT)
RETURNS public.community_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_mem public.community_members%ROWTYPE;
    v_other_id TEXT;
    v_msg public.community_messages%ROWTYPE;
BEGIN
    v_mem := public.community_assert_can_participate();
    PERFORM public.community_check_rate_limit('dm:' || v_mem.user_id, 30, 60);

    IF NOT EXISTS (SELECT 1 FROM public.community_conversation_members WHERE conversation_id = p_conversation_id AND user_id = v_mem.user_id) THEN
        RAISE EXCEPTION 'Not a participant of this conversation.' USING ERRCODE = '42501';
    END IF;

    SELECT user_id INTO v_other_id FROM public.community_conversation_members WHERE conversation_id = p_conversation_id AND user_id <> v_mem.user_id LIMIT 1;
    IF v_other_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.community_user_blocks
        WHERE (blocker_id = v_mem.user_id AND blocked_id = v_other_id)
           OR (blocker_id = v_other_id AND blocked_id = v_mem.user_id)
    ) THEN
        RAISE EXCEPTION 'Direct messaging is blocked.' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.community_messages (conversation_id, sender_id, body)
    VALUES (p_conversation_id, v_mem.user_id, trim(p_body))
    RETURNING * INTO v_msg;

    UPDATE public.community_conversations SET last_message_at = NOW() WHERE id = p_conversation_id;
    RETURN v_msg;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_set_community_mode(p_mode TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_mode TEXT := upper(trim(COALESCE(p_mode, 'DEMO')));
BEGIN
    IF v_uid IS NULL OR public.community_caller_role() <> 'ADMIN' THEN
        RAISE EXCEPTION 'Only Admins can change community environment mode.' USING ERRCODE = '42501';
    END IF;
    IF v_mode NOT IN ('DEMO', 'PRODUCTION') THEN
        RAISE EXCEPTION 'Mode must be DEMO or PRODUCTION.';
    END IF;
    INSERT INTO public.community_settings (setting_key, setting_value, updated_at)
    VALUES ('content_mode', jsonb_build_object('mode', v_mode), NOW())
    ON CONFLICT (setting_key) DO UPDATE SET setting_value = jsonb_build_object('mode', v_mode), updated_at = NOW();
    RETURN jsonb_build_object('mode', v_mode);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_manage_seeded_post(p_discussion_id UUID, p_action TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid TEXT := public.community_auth_uid();
    v_act TEXT := upper(trim(COALESCE(p_action, 'ARCHIVE')));
BEGIN
    IF v_uid IS NULL OR public.community_caller_role() <> 'ADMIN' THEN
        RAISE EXCEPTION 'Only Admins can manage seeded content.' USING ERRCODE = '42501';
    END IF;
    IF v_act = 'ARCHIVE' THEN
        UPDATE public.community_discussions SET is_archived = TRUE, updated_at = NOW() WHERE id = p_discussion_id AND is_seeded = TRUE;
    ELSIF v_act = 'RESTORE' THEN
        UPDATE public.community_discussions SET is_archived = FALSE, deleted_at = NULL, updated_at = NOW() WHERE id = p_discussion_id AND is_seeded = TRUE;
    ELSIF v_act = 'DELETE' THEN
        UPDATE public.community_discussions SET deleted_at = NOW(), updated_at = NOW() WHERE id = p_discussion_id AND is_seeded = TRUE;
    END IF;
    RETURN jsonb_build_object('ok', TRUE, 'action', v_act);
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. ROW LEVEL SECURITY POLICIES (Firebase JWT via community_auth_uid())
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
    v_tables TEXT[] := ARRAY[
        'community_settings', 'community_rate_limits', 'community_members', 'community_rules', 'community_rule_acceptances',
        'community_categories', 'community_discussions', 'community_discussion_media',
        'community_comments', 'community_reactions', 'community_bookmarks',
        'community_reports', 'community_moderation_actions', 'community_restrictions',
        'community_notifications', 'community_conversations', 'community_conversation_members',
        'community_messages', 'community_user_blocks'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_tables LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
    END LOOP;
END $$;

DROP POLICY IF EXISTS p_comm_members_read ON public.community_members;
CREATE POLICY p_comm_members_read ON public.community_members FOR SELECT TO anon, authenticated USING (is_public_profile = TRUE OR user_id = public.community_auth_uid() OR public.community_caller_role() IN ('ADMIN', 'MODERATOR'));
DROP POLICY IF EXISTS p_comm_members_self_upd ON public.community_members;
CREATE POLICY p_comm_members_self_upd ON public.community_members FOR UPDATE TO anon, authenticated USING (user_id = public.community_auth_uid()) WITH CHECK (user_id = public.community_auth_uid());

CREATE OR REPLACE FUNCTION public.community_guard_member_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated') THEN
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.membership_status IS DISTINCT FROM OLD.membership_status
           OR NEW.restricted_until IS DISTINCT FROM OLD.restricted_until THEN
            RAISE EXCEPTION 'Forbidden: role and membership status are server-controlled.' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_member_self_update ON public.community_members;
CREATE TRIGGER trg_guard_member_self_update
    BEFORE UPDATE ON public.community_members
    FOR EACH ROW EXECUTE FUNCTION public.community_guard_member_update();

DROP POLICY IF EXISTS p_comm_rules_read ON public.community_rules;
CREATE POLICY p_comm_rules_read ON public.community_rules FOR SELECT TO anon, authenticated USING (is_active = TRUE);
DROP POLICY IF EXISTS p_comm_rule_acc_self ON public.community_rule_acceptances;
CREATE POLICY p_comm_rule_acc_self ON public.community_rule_acceptances FOR SELECT TO anon, authenticated USING (user_id = public.community_auth_uid());

DROP POLICY IF EXISTS p_comm_cats_read ON public.community_categories;
CREATE POLICY p_comm_cats_read ON public.community_categories FOR SELECT TO anon, authenticated USING (is_active = TRUE);
DROP POLICY IF EXISTS p_comm_cats_admin ON public.community_categories;
CREATE POLICY p_comm_cats_admin ON public.community_categories FOR ALL TO anon, authenticated USING (public.community_caller_role() = 'ADMIN') WITH CHECK (public.community_caller_role() = 'ADMIN');

DROP POLICY IF EXISTS p_comm_settings_read ON public.community_settings;
CREATE POLICY p_comm_settings_read ON public.community_settings FOR SELECT TO anon, authenticated USING (TRUE);

DROP POLICY IF EXISTS p_comm_disc_read ON public.community_discussions;
CREATE POLICY p_comm_disc_read ON public.community_discussions FOR SELECT TO anon, authenticated USING (
    deleted_at IS NULL
    AND (
        public.community_caller_role() IN ('ADMIN', 'MODERATOR')
        OR (
            is_archived = FALSE
            AND (
                is_seeded = FALSE
                OR seed_key IN ('post_01_welcome', 'post_10_guidelines')
                OR COALESCE((SELECT setting_value ->> 'mode' FROM public.community_settings WHERE setting_key = 'content_mode'), 'DEMO') = 'DEMO'
            )
        )
    )
);
DROP POLICY IF EXISTS p_comm_disc_author_upd ON public.community_discussions;
CREATE POLICY p_comm_disc_author_upd ON public.community_discussions FOR UPDATE TO anon, authenticated USING (author_id = public.community_auth_uid() OR public.community_caller_role() IN ('ADMIN', 'MODERATOR')) WITH CHECK (author_id = public.community_auth_uid() OR public.community_caller_role() IN ('ADMIN', 'MODERATOR'));

DROP POLICY IF EXISTS p_comm_media_read ON public.community_discussion_media;
CREATE POLICY p_comm_media_read ON public.community_discussion_media FOR SELECT TO anon, authenticated USING (public.community_auth_uid() IS NOT NULL);
DROP POLICY IF EXISTS p_comm_media_ins ON public.community_discussion_media;
CREATE POLICY p_comm_media_ins ON public.community_discussion_media FOR INSERT TO anon, authenticated WITH CHECK (uploader_id = public.community_auth_uid());

DROP POLICY IF EXISTS p_comm_comments_read ON public.community_comments;
CREATE POLICY p_comm_comments_read ON public.community_comments FOR SELECT TO anon, authenticated USING (deleted_at IS NULL);
DROP POLICY IF EXISTS p_comm_comments_upd ON public.community_comments;
CREATE POLICY p_comm_comments_upd ON public.community_comments FOR UPDATE TO anon, authenticated USING (author_id = public.community_auth_uid() OR public.community_caller_role() IN ('ADMIN', 'MODERATOR'));

DROP POLICY IF EXISTS p_comm_react_read ON public.community_reactions;
CREATE POLICY p_comm_react_read ON public.community_reactions FOR SELECT TO anon, authenticated USING (TRUE);
DROP POLICY IF EXISTS p_comm_book_self ON public.community_bookmarks;
CREATE POLICY p_comm_book_self ON public.community_bookmarks FOR SELECT TO anon, authenticated USING (user_id = public.community_auth_uid());

DROP POLICY IF EXISTS p_comm_reports_mod ON public.community_reports;
CREATE POLICY p_comm_reports_mod ON public.community_reports FOR SELECT TO anon, authenticated USING (reporter_id = public.community_auth_uid() OR public.community_caller_role() IN ('ADMIN', 'MODERATOR'));
DROP POLICY IF EXISTS p_comm_mod_act_read ON public.community_moderation_actions;
CREATE POLICY p_comm_mod_act_read ON public.community_moderation_actions FOR SELECT TO anon, authenticated USING (public.community_caller_role() IN ('ADMIN', 'MODERATOR'));
DROP POLICY IF EXISTS p_comm_restr_read ON public.community_restrictions;
CREATE POLICY p_comm_restr_read ON public.community_restrictions FOR SELECT TO anon, authenticated USING (user_id = public.community_auth_uid() OR public.community_caller_role() IN ('ADMIN', 'MODERATOR'));
DROP POLICY IF EXISTS p_comm_restr_appeal ON public.community_restrictions;
CREATE POLICY p_comm_restr_appeal ON public.community_restrictions FOR UPDATE TO anon, authenticated USING (user_id = public.community_auth_uid()) WITH CHECK (user_id = public.community_auth_uid());

DROP POLICY IF EXISTS p_comm_notif_self ON public.community_notifications;
CREATE POLICY p_comm_notif_self ON public.community_notifications FOR ALL TO anon, authenticated USING (user_id = public.community_auth_uid()) WITH CHECK (user_id = public.community_auth_uid());

DROP POLICY IF EXISTS p_comm_conv_mem ON public.community_conversation_members;
CREATE POLICY p_comm_conv_mem ON public.community_conversation_members FOR ALL TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.community_conversation_members m WHERE m.conversation_id = community_conversation_members.conversation_id AND m.user_id = public.community_auth_uid()));
DROP POLICY IF EXISTS p_comm_conv_read ON public.community_conversations;
CREATE POLICY p_comm_conv_read ON public.community_conversations FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.community_conversation_members m WHERE m.conversation_id = id AND m.user_id = public.community_auth_uid()));
DROP POLICY IF EXISTS p_comm_msgs_read ON public.community_messages;
CREATE POLICY p_comm_msgs_read ON public.community_messages FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.community_conversation_members m WHERE m.conversation_id = conversation_id AND m.user_id = public.community_auth_uid()));
DROP POLICY IF EXISTS p_comm_blocks_self ON public.community_user_blocks;
CREATE POLICY p_comm_blocks_self ON public.community_user_blocks FOR ALL TO anon, authenticated USING (blocker_id = public.community_auth_uid()) WITH CHECK (blocker_id = public.community_auth_uid());

-- Storage Bucket (Private, 2MB Image Limit)
DO $$
BEGIN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('community_media', 'community_media', FALSE, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp'])
    ON CONFLICT (id) DO NOTHING;

    DROP POLICY IF EXISTS p_comm_storage_read ON storage.objects;
    CREATE POLICY p_comm_storage_read ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'community_media' AND public.community_auth_uid() IS NOT NULL);
    DROP POLICY IF EXISTS p_comm_storage_ins ON storage.objects;
    CREATE POLICY p_comm_storage_ins ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = 'community_media' AND (storage.foldername(name))[1] = public.community_auth_uid());
    DROP POLICY IF EXISTS p_comm_storage_del ON storage.objects;
    CREATE POLICY p_comm_storage_del ON storage.objects FOR DELETE TO anon, authenticated USING (bucket_id = 'community_media' AND (storage.foldername(name))[1] = public.community_auth_uid());
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Configure community_media storage policies in Supabase Storage Dashboard if needed.';
END $$;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
REVOKE ALL ON TABLE public.community_rate_limits FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.community_auth_uid(), public.community_auth_email(),
    public.community_caller_role(), public.rpc_ensure_community_member(TEXT, TEXT),
    public.rpc_accept_community_rule(INT), public.rpc_create_discussion(UUID, TEXT, TEXT, TEXT, TEXT[], BOOLEAN),
    public.rpc_create_comment(UUID, UUID, TEXT), public.rpc_toggle_reaction(UUID, TEXT),
    public.rpc_toggle_bookmark(UUID), public.rpc_accept_answer(UUID, UUID),
    public.rpc_submit_report(TEXT, TEXT, TEXT, TEXT), public.rpc_moderate_content(TEXT, TEXT, TEXT, TEXT, UUID),
    public.rpc_moderate_member(TEXT, TEXT, TEXT, INT, TEXT), public.rpc_publish_community_rule(TEXT, TEXT, BOOLEAN),
    public.rpc_admin_set_community_mode(TEXT), public.rpc_admin_manage_seeded_post(UUID, TEXT),
    public.rpc_start_or_get_dm(TEXT), public.rpc_send_dm(UUID, TEXT) TO anon, authenticated;
