-- void:allow-destructive
DROP TABLE chat_attachments;
--> statement-breakpoint
DROP TABLE chat_attachment_cleanup;
--> statement-breakpoint
DROP TABLE messages;
--> statement-breakpoint
DELETE FROM rate_limits WHERE key GLOB 'chat-*';
