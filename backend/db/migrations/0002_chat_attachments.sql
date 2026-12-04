CREATE TABLE chat_attachments (
  key TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages (id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX chat_attachments_message_id ON chat_attachments (message_id);
--> statement-breakpoint

CREATE TABLE chat_attachment_cleanup (
  key TEXT PRIMARY KEY
);
--> statement-breakpoint

INSERT INTO chat_attachments (key, message_id)
SELECT json_extract(file.value, '$.key'), messages.id
FROM messages, json_each(messages.files) AS file;
--> statement-breakpoint

CREATE TRIGGER chat_attachments_after_send
AFTER INSERT ON messages
BEGIN
  INSERT INTO chat_attachments (key, message_id)
  SELECT json_extract(value, '$.key'), NEW.id FROM json_each(NEW.files);
END;
--> statement-breakpoint

CREATE TRIGGER chat_attachments_after_edit
AFTER UPDATE OF files ON messages
BEGIN
  DELETE FROM chat_attachments
  WHERE message_id = NEW.id
  AND key NOT IN (SELECT json_extract(value, '$.key') FROM json_each(NEW.files));

  INSERT OR IGNORE INTO chat_attachments (key, message_id)
  SELECT json_extract(value, '$.key'), NEW.id FROM json_each(NEW.files);
END;
--> statement-breakpoint

CREATE TRIGGER chat_attachment_cleanup_after_unlink
AFTER DELETE ON chat_attachments
BEGIN
  INSERT OR IGNORE INTO chat_attachment_cleanup (key) VALUES (OLD.key);
END;
