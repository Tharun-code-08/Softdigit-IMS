-- The assistant panel in the website (and later the phone app) drafts actions for approval like WhatsApp does.
-- Its conversation hangs off a channel link of its own kind, so the WhatsApp code (which reads WHATSAPP links
-- only) never sees it.
ALTER TYPE "ChatChannel" ADD VALUE IF NOT EXISTS 'IN_APP';
