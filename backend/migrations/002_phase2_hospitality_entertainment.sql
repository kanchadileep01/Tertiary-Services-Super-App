-- Phase 2: hospitality + entertainment additions.

ALTER TABLE properties ADD COLUMN amenities VARCHAR(500) NULL AFTER location;

ALTER TABLE hotel_bookings
  ADD COLUMN contact_name  VARCHAR(120) NULL AFTER guest_count,
  ADD COLUMN contact_phone VARCHAR(30)  NULL AFTER contact_name,
  ADD COLUMN cancelled_at  TIMESTAMP NULL;

ALTER TABLE event_reservations
  ADD COLUMN cancelled_at TIMESTAMP NULL,
  ADD COLUMN updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP;

ALTER TABLE events ADD KEY idx_events_organizer (organizer_id);

-- Duplicate-submit protection (PRD 12.1 / NFR-14). One row per (user, client-supplied key).
CREATE TABLE idempotency_keys (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED NOT NULL,
  idem_key        VARCHAR(64) NOT NULL,
  endpoint        VARCHAR(60) NOT NULL,
  response_status SMALLINT NULL COMMENT 'NULL while the first request is still in flight',
  response_body   TEXT NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_idem_user_key (user_id, idem_key),
  KEY idx_idem_created (created_at),
  CONSTRAINT fk_idem_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
