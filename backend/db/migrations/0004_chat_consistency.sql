ALTER TABLE messages ADD COLUMN instance_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint

UPDATE messages SET instance_id = revision WHERE instance_id = '';
--> statement-breakpoint

CREATE TRIGGER messages_set_instance_id
AFTER INSERT ON messages WHEN NEW.instance_id = ''
BEGIN
  UPDATE messages SET instance_id = NEW.revision WHERE id = NEW.id;
END;
--> statement-breakpoint

ALTER TABLE chat_attachment_cleanup ADD COLUMN delete_after INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint

CREATE INDEX chat_attachment_cleanup_delete_after ON chat_attachment_cleanup (delete_after);
--> statement-breakpoint

CREATE TRIGGER chat_attachments_clear_pending_upload
AFTER INSERT ON chat_attachments
BEGIN
  DELETE FROM chat_attachment_cleanup WHERE key = NEW.key;
END;
--> statement-breakpoint
