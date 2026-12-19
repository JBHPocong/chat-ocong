-- Chat Ocong — Cloudflare D1 / SQLite Schema
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  username TEXT,
  password_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  google_uid TEXT,
  avatar_url TEXT DEFAULT '',
  auth_provider TEXT NOT NULL DEFAULT 'local',
  premium_blocked INTEGER NOT NULL DEFAULT 0,
  premium_blocked_reason TEXT DEFAULT '',
  appeal_message TEXT DEFAULT '',
  appeal_status TEXT DEFAULT '',
  appeal_submitted_at DATETIME,
  appeal_count INTEGER NOT NULL DEFAULT 0,
  appeal_rejected_count INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_identities (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('local', 'google')),
  provider_uid TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  email_verified INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (provider, provider_uid),
  UNIQUE (user_id, provider),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_identities_user ON user_identities(user_id);
CREATE INDEX IF NOT EXISTS idx_user_identities_provider_email ON user_identities(provider, email);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  project_name TEXT DEFAULT '',
  project_id TEXT DEFAULT '',
  share_token TEXT UNIQUE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  tool_used TEXT DEFAULT '',
  original_code TEXT DEFAULT '',
  fixed_code TEXT DEFAULT '',
  attachments_meta TEXT DEFAULT '[]',
  sources_json TEXT DEFAULT '[]',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER UNIQUE NOT NULL,
  theme TEXT NOT NULL DEFAULT 'dark',
  preferences TEXT NOT NULL DEFAULT '{}',
  ai_language TEXT NOT NULL DEFAULT 'automatic',
  ai_language_mode TEXT NOT NULL DEFAULT 'auto',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_ai_configs (
  id TEXT PRIMARY KEY,
  user_id INTEGER UNIQUE NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  provider_id TEXT NOT NULL DEFAULT 'openai',
  protocol TEXT NOT NULL DEFAULT 'openai_compat',
  model_id TEXT NOT NULL DEFAULT '',
  base_url TEXT DEFAULT '',
  api_key_enc TEXT DEFAULT '',
  api_key_hint TEXT DEFAULT '',
  key_version INTEGER NOT NULL DEFAULT 1,
  last_test_status TEXT NOT NULL DEFAULT 'not_configured',
  last_test_message TEXT DEFAULT '',
  last_tested_at DATETIME,
  capabilities_json TEXT DEFAULT '{}',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS memory (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  rating TEXT NOT NULL CHECK (rating IN ('like', 'dislike')),
  note TEXT DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, message_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  conversation_id TEXT,
  filename TEXT NOT NULL,
  mime_type TEXT DEFAULT 'text/plain',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  tool TEXT NOT NULL DEFAULT 'review',
  prompt TEXT NOT NULL,
  cadence TEXT NOT NULL DEFAULT 'weekly',
  last_run_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  invoice_code TEXT UNIQUE NOT NULL,
  plan TEXT NOT NULL DEFAULT 'pro',
  amount_idr INTEGER NOT NULL DEFAULT 49000,
  qr_payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'cancelled')),
  proof_note TEXT DEFAULT '',
  proof_submitted_at DATETIME,
  paid_at DATETIME,
  expires_at DATETIME NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS email_otps (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'register',
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at DATETIME NOT NULL,
  used_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Workspace, Multi-file Editor, Codebase Intelligence, GitHub Sync, Diff Checkpoints, Agent Runs
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  entry_file TEXT DEFAULT 'index.html',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS project_files (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'plaintext',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (project_id, path),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS project_file_versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  checkpoint_id TEXT DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS project_checkpoints (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  label TEXT NOT NULL,
  summary TEXT DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS project_checkpoint_files (
  id TEXT PRIMARY KEY,
  checkpoint_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  path TEXT NOT NULL,
  existed INTEGER NOT NULL DEFAULT 1,
  content TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'plaintext',
  FOREIGN KEY (checkpoint_id) REFERENCES project_checkpoints(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  instruction TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  plan_json TEXT DEFAULT '[]',
  steps_json TEXT DEFAULT '[]',
  logs_json TEXT DEFAULT '[]',
  patch_json TEXT DEFAULT '[]',
  token_usage_json TEXT DEFAULT '{}',
  iterations INTEGER NOT NULL DEFAULT 0,
  checkpoint_id TEXT DEFAULT '',
  report TEXT DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON conversations(user_id, archived, pinned, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_share_token ON conversations(share_token);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_memory_user_created ON memory(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_user_message ON feedback(user_id, message_id);
CREATE INDEX IF NOT EXISTS idx_files_user ON files(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_schedules_user ON schedules(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_user_created ON payments(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_otps_email_created ON email_otps(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_user_updated ON projects(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_files_proj_path ON project_files(project_id, path);
CREATE INDEX IF NOT EXISTS idx_project_file_versions_file ON project_file_versions(project_id, file_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_checkpoints_proj ON project_checkpoints(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_checkpoint_files_cp ON project_checkpoint_files(checkpoint_id);
CREATE INDEX IF NOT EXISTS idx_agent_runs_proj ON agent_runs(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS preview_frames (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  project_id TEXT NOT NULL,
  html TEXT NOT NULL,
  nonce TEXT NOT NULL,
  handler_hashes_json TEXT DEFAULT '[]',
  expires_at INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_preview_frames_expires ON preview_frames(expires_at);

-- External RAG Documents & Vector Chunks (strict user_id & project_id isolation)
CREATE TABLE IF NOT EXISTS rag_documents (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  filename TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'text/plain',
  source_type TEXT NOT NULL DEFAULT 'upload',
  content_hash TEXT NOT NULL DEFAULT '',
  char_count INTEGER NOT NULL DEFAULT 0,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  embedding_provider TEXT NOT NULL DEFAULT 'd1-hybrid',
  vector_synced INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_rag_documents_user_proj ON rag_documents(user_id, project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_rag_documents_hash ON rag_documents(user_id, project_id, content_hash);

CREATE TABLE IF NOT EXISTS rag_chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  embedding_json TEXT NOT NULL DEFAULT '[]',
  token_count INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (document_id) REFERENCES rag_documents(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_user_proj_doc ON rag_chunks(user_id, project_id, document_id, chunk_index ASC);

-- Real Linux Workspace Terminal Command History (strict user_id + project_id isolation, secret-filtered)
CREATE TABLE IF NOT EXISTS terminal_history (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  project_id TEXT NOT NULL,
  command TEXT NOT NULL,
  cwd TEXT NOT NULL DEFAULT '.',
  exit_code INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_terminal_history_user_proj ON terminal_history(user_id, project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_ai_configs_user ON user_ai_configs(user_id);

-- Chunked / Resumable Large ZIP Upload Sessions (strict user_id & project_id isolation)
CREATE TABLE IF NOT EXISTS zip_upload_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  total_bytes INTEGER NOT NULL,
  chunk_size INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  received_chunks_json TEXT NOT NULL DEFAULT '[]',
  received_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploading',
  storage_mode TEXT NOT NULL DEFAULT 'disk',
  error_message TEXT DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_zip_sessions_user_proj ON zip_upload_sessions(user_id, project_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS zip_upload_chunks (
  session_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  chunk_base64 TEXT NOT NULL DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (session_id, chunk_index),
  FOREIGN KEY (session_id) REFERENCES zip_upload_sessions(id) ON DELETE CASCADE
);

-- GitHub Account Connection & Workspace Repository Links (strict user_id & project_id isolation)
CREATE TABLE IF NOT EXISTS user_github_connections (
  user_id INTEGER PRIMARY KEY,
  github_user_id TEXT NOT NULL DEFAULT '',
  github_login TEXT NOT NULL,
  avatar_url TEXT DEFAULT '',
  token_enc TEXT NOT NULL,
  token_hint TEXT DEFAULT '',
  scope TEXT DEFAULT '',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS project_github_links (
  project_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  owner TEXT NOT NULL,
  repo TEXT NOT NULL,
  full_name TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT 'main',
  default_branch TEXT NOT NULL DEFAULT 'main',
  is_private INTEGER NOT NULL DEFAULT 0,
  last_commit_sha TEXT DEFAULT '',
  last_synced_at DATETIME,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_project_github_links_user ON project_github_links(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS github_oauth_states (
  state_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  nonce_hash TEXT NOT NULL DEFAULT '',
  client_origin TEXT NOT NULL DEFAULT '',
  client_mode TEXT NOT NULL DEFAULT 'web',
  redirect_uri TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_github_oauth_states_expires ON github_oauth_states(expires_at);

-- Plugin Marketplace, Installed User Extensions & MCP Servers (strict user_id & plugin_id isolation)
CREATE TABLE IF NOT EXISTS plugin_marketplace_items (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'skills',
  author TEXT NOT NULL DEFAULT 'Komunitas',
  version TEXT NOT NULL DEFAULT '1.0.0',
  latest_version TEXT NOT NULL DEFAULT '1.0.0',
  summary TEXT NOT NULL DEFAULT '',
  readme TEXT NOT NULL DEFAULT '',
  source_platform TEXT NOT NULL DEFAULT 'chat-ocong',
  source_type TEXT NOT NULL DEFAULT 'builtin',
  source_url TEXT NOT NULL DEFAULT '',
  manifest_json TEXT NOT NULL DEFAULT '{}',
  components_json TEXT NOT NULL DEFAULT '{}',
  compatibility_json TEXT NOT NULL DEFAULT '{}',
  permissions_json TEXT NOT NULL DEFAULT '[]',
  owner_user_id INTEGER,
  is_public INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_plugin_marketplace_category ON plugin_marketplace_items(category, is_public, owner_user_id);
CREATE INDEX IF NOT EXISTS idx_plugin_marketplace_slug ON plugin_marketplace_items(slug);

CREATE TABLE IF NOT EXISTS user_installed_plugins (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  plugin_id TEXT NOT NULL,
  installed_version TEXT NOT NULL DEFAULT '1.0.0',
  enabled INTEGER NOT NULL DEFAULT 1,
  scope TEXT NOT NULL DEFAULT 'user',
  project_id TEXT NOT NULL DEFAULT '',
  config_enc TEXT NOT NULL DEFAULT '',
  granted_permissions_json TEXT NOT NULL DEFAULT '[]',
  source_meta_json TEXT NOT NULL DEFAULT '{}',
  installed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, plugin_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (plugin_id) REFERENCES plugin_marketplace_items(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_installed_plugins_user ON user_installed_plugins(user_id, enabled);

CREATE TABLE IF NOT EXISTS user_mcp_servers (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  plugin_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  transport TEXT NOT NULL DEFAULT 'streamable_http',
  endpoint_url TEXT NOT NULL DEFAULT '',
  gateway_target TEXT NOT NULL DEFAULT '',
  command TEXT NOT NULL DEFAULT '',
  args_json TEXT NOT NULL DEFAULT '[]',
  auth_type TEXT NOT NULL DEFAULT 'none',
  auth_config_enc TEXT NOT NULL DEFAULT '',
  auth_tokens_enc TEXT NOT NULL DEFAULT '',
  oauth_meta_json TEXT NOT NULL DEFAULT '{}',
  headers_enc TEXT NOT NULL DEFAULT '',
  env_enc TEXT NOT NULL DEFAULT '',
  default_permission TEXT NOT NULL DEFAULT 'ask',
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'disconnected',
  status_message TEXT NOT NULL DEFAULT '',
  sync_status TEXT NOT NULL DEFAULT 'idle',
  protocol_version TEXT NOT NULL DEFAULT '',
  server_info_json TEXT NOT NULL DEFAULT '{}',
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  session_id TEXT NOT NULL DEFAULT '',
  last_connected_at DATETIME,
  last_checked_at DATETIME,
  last_synced_at DATETIME,
  discovered_tools_json TEXT NOT NULL DEFAULT '[]',
  discovered_resources_json TEXT NOT NULL DEFAULT '[]',
  discovered_prompts_json TEXT NOT NULL DEFAULT '[]',
  tool_permissions_json TEXT NOT NULL DEFAULT '{}',
  error_log_json TEXT NOT NULL DEFAULT '[]',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_mcp_servers_user ON user_mcp_servers(user_id, enabled);
CREATE INDEX IF NOT EXISTS idx_user_mcp_servers_plugin ON user_mcp_servers(user_id, plugin_id);

CREATE TABLE IF NOT EXISTS mcp_oauth_states (
  state_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  server_id TEXT NOT NULL,
  nonce_hash TEXT NOT NULL DEFAULT '',
  code_verifier_enc TEXT NOT NULL DEFAULT '',
  client_origin TEXT NOT NULL DEFAULT '',
  client_mode TEXT NOT NULL DEFAULT 'web',
  redirect_uri TEXT NOT NULL,
  resource_url TEXT NOT NULL DEFAULT '',
  token_endpoint TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_states_expires ON mcp_oauth_states(expires_at);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_states_server ON mcp_oauth_states(user_id, server_id);


