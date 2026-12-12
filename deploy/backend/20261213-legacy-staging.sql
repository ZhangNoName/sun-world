-- One-time normalization of the restored pre-release schema. Never run against the live database.
-- Run with mysql in batch mode without --force. The guard fails outside the staging databases.
SET @sandbox_guard = IF(DATABASE() REGEXP '^sw_20261213_(trial|stage|test)$', 'SELECT 1', 'STOP');
PREPARE ensure_staging FROM @sandbox_guard;
EXECUTE ensure_staging;
DEALLOCATE PREPARE ensure_staging;
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO';
ALTER TABLE user_roles DROP FOREIGN KEY user_roles_ibfk_1, DROP FOREIGN KEY user_roles_ibfk_2;
ALTER TABLE role_resources DROP FOREIGN KEY role_resources_ibfk_1, DROP FOREIGN KEY role_resources_ibfk_2;
ALTER TABLE resources DROP FOREIGN KEY resources_ibfk_1;
ALTER TABLE users
  MODIFY id INT NOT NULL AUTO_INCREMENT,
  MODIFY name VARCHAR(255) NOT NULL,
  MODIFY sex INT NOT NULL DEFAULT 0,
  MODIFY age INT NOT NULL DEFAULT 0,
  MODIFY phone VARCHAR(64) NOT NULL DEFAULT '',
  MODIFY email VARCHAR(255) NOT NULL,
  MODIFY create_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  MODIFY status TINYINT(1) NOT NULL DEFAULT 1,
  DROP INDEX username, ADD KEY idx_users_display_name (name),
  ADD UNIQUE INDEX idx_users_username (username);
ALTER TABLE users ADD KEY idx_users_email (email);
ALTER TABLE roles
  MODIFY id INT NOT NULL AUTO_INCREMENT,
  MODIFY name VARCHAR(255) NOT NULL,
  MODIFY code VARCHAR(128) NOT NULL,
  MODIFY description VARCHAR(500) NULL,
  MODIFY create_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  RENAME INDEX code TO idx_roles_code;
ALTER TABLE resources
  MODIFY id INT NOT NULL AUTO_INCREMENT,
  MODIFY parent_id INT NULL,
  MODIFY name VARCHAR(255) NOT NULL,
  MODIFY code VARCHAR(128) NOT NULL,
  MODIFY `type` VARCHAR(64) NOT NULL,
  MODIFY path VARCHAR(500) NOT NULL DEFAULT '',
  MODIFY create_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  RENAME INDEX code TO idx_resources_code;
ALTER TABLE resources ADD CONSTRAINT resources_ibfk_1 FOREIGN KEY (parent_id) REFERENCES resources(id) ON DELETE SET NULL;
ALTER TABLE user_roles
  MODIFY user_id INT NOT NULL, MODIFY role_id INT NOT NULL,
  ADD UNIQUE INDEX idx_user_roles_legacy_id (id),
  DROP PRIMARY KEY, ADD PRIMARY KEY (user_id,role_id),
  DROP INDEX uniq_user_role, RENAME INDEX role_id TO idx_user_roles_role_id;
ALTER TABLE user_roles
  ADD CONSTRAINT user_roles_ibfk_1 FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  ADD CONSTRAINT user_roles_ibfk_2 FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE;
ALTER TABLE role_resources
  MODIFY role_id INT NOT NULL, MODIFY resource_id INT NOT NULL,
  ADD UNIQUE INDEX idx_role_resources_legacy_id (id),
  DROP PRIMARY KEY, ADD PRIMARY KEY (role_id,resource_id),
  DROP INDEX uniq_role_resource, RENAME INDEX resource_id TO idx_role_resources_resource_id;
ALTER TABLE role_resources
  ADD CONSTRAINT role_resources_ibfk_1 FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  ADD CONSTRAINT role_resources_ibfk_2 FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE;
ALTER TABLE tag CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci, ADD UNIQUE INDEX idx_tag_name (name);
ALTER TABLE category DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci, RENAME INDEX name TO idx_category_name;
ALTER TABLE blog
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci,
  MODIFY title VARCHAR(255) CHARACTER SET utf8mb4 NOT NULL,
  MODIFY author VARCHAR(255) CHARACTER SET utf8mb4 NULL,
  MODIFY abstract VARCHAR(1000) CHARACTER SET utf8mb4 NOT NULL DEFAULT '',
  MODIFY updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  MODIFY is_deleted TINYINT(1) NOT NULL DEFAULT 0,
  MODIFY view_num INT UNSIGNED NOT NULL DEFAULT 0, MODIFY byte_num INT UNSIGNED NOT NULL DEFAULT 0,
  ADD INDEX idx_blog_category (category);
ALTER TABLE blog_tag RENAME INDEX tag_id TO idx_blog_tag_tag_id;
ALTER TABLE ai_provider_catalog ADD COLUMN is_default TINYINT(1) NOT NULL DEFAULT 0,
  ADD KEY idx_ai_provider_catalog_default (is_default,is_enabled);
