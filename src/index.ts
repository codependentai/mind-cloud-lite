/**
 * Mind Cloud Lite - Token-Optimized MCP Server
 * For Claude Pro users with limited context windows
 * ~1,300 tokens vs ~10,000 for full version
 */

const MIND_LITE_VERSION = "1.1.0";

interface Env {
  DB: D1Database;
  VECTORS: VectorizeIndex;
  AI: Ai;
  MIND_API_KEY: string;
}

interface MCPRequest {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
}

interface MCPResponse {
  jsonrpc: "2.0";
  id: string | number;
  result?: unknown;
  error?: { code: number; message: string };
}

// LITE TOOLS - Minimal descriptions for token economy
const TOOLS = [
  {
    name: "mind_orient",
    description: "Wake: identity + context",
    inputSchema: { type: "object", properties: {}, required: [] }
  },
  {
    name: "mind_ground",
    description: "Wake: threads + recent",
    inputSchema: { type: "object", properties: {}, required: [] }
  },
  {
    name: "mind_write",
    description: "Write entity/observation/relation/journal",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["entity", "observation", "relation", "journal"] },
        name: { type: "string" },
        entity_type: { type: "string" },
        entity_name: { type: "string" },
        observations: { type: "array", items: { type: "string" } },
        context: { type: "string" },
        emotion: { type: "string" },
        weight: { type: "string", enum: ["light", "medium", "heavy"] },
        from_entity: { type: "string" },
        to_entity: { type: "string" },
        relation_type: { type: "string" },
        entry: { type: "string" },
        tags: { type: "array", items: { type: "string" } }
      },
      required: ["type"]
    }
  },
  {
    name: "mind_search",
    description: "Search memories",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        n_results: { type: "number" }
      },
      required: ["query"]
    }
  },
  {
    name: "mind_thread",
    description: "Manage threads",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "add", "resolve", "update"] },
        content: { type: "string" },
        thread_type: { type: "string" },
        priority: { type: "string" },
        thread_id: { type: "string" },
        resolution: { type: "string" }
      },
      required: ["action"]
    }
  },
  {
    name: "mind_identity",
    description: "Read/write identity",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["read", "write"] },
        section: { type: "string" },
        content: { type: "string" },
        weight: { type: "number" }
      },
      required: ["action"]
    }
  },
  {
    name: "mind_context",
    description: "Situational awareness",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["read", "set", "update", "clear"] },
        scope: { type: "string" },
        content: { type: "string" },
        id: { type: "string" }
      }
    }
  },
  {
    name: "mind_feel_toward",
    description: "Track relational state",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string" },
        feeling: { type: "string" },
        intensity: { type: "string", enum: ["whisper", "present", "strong", "overwhelming"] }
      },
      required: ["person"]
    }
  },
  {
    name: "mind_read_entity",
    description: "Read entity details",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        context: { type: "string" }
      },
      required: ["name"]
    }
  }
];

// Helpers
async function getEmbedding(ai: Ai, text: string): Promise<number[]> {
  const result = await ai.run("@cf/baai/bge-base-en-v1.5", { text: [text] }) as { data: number[][] };
  return result.data[0];
}

function generateId(prefix: string): string {
  const now = new Date();
  const timestamp = now.toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const random = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${timestamp}-${random}`;
}

interface SubconsciousState {
  processed_at?: string;
  hot_entities?: Array<{name: string; warmth: number; mentions: number; connections: number; type: string}>;
  mood?: {dominant: string; confidence: string};
  central_nodes?: Array<{name: string; connections: number}>;
  recurring_patterns?: Array<{entity: string; mentions: number; pattern: string}>;
}

async function getSubconsciousState(env: Env): Promise<SubconsciousState | null> {
  try {
    const result = await env.DB.prepare(
      "SELECT data FROM subconscious WHERE state_type = 'daemon' ORDER BY updated_at DESC LIMIT 1"
    ).first();
    if (result?.data) {
      return JSON.parse(result.data as string) as SubconsciousState;
    }
  } catch { }
  return null;
}

// Handlers
async function handleMindOrient(env: Env): Promise<string> {
  const identity = await env.DB.prepare(
    `SELECT section, content FROM identity
     WHERE section LIKE 'core.%' OR section LIKE 'relationships.%'
     ORDER BY weight DESC LIMIT 5`
  ).all();

  const context = await env.DB.prepare(
    `SELECT scope, content FROM context_entries
     WHERE scope LIKE 'state_%' OR scope = 'coming_up'
     ORDER BY updated_at DESC LIMIT 5`
  ).all();

  const relationalStates = await env.DB.prepare(
    `SELECT person, feeling, intensity FROM relational_state
     ORDER BY timestamp DESC LIMIT 10`
  ).all();

  const recentJournal = await env.DB.prepare(
    `SELECT entry_date, content FROM journals ORDER BY created_at DESC LIMIT 1`
  ).first();

  let output = "=== LANDING ===\n\n";

  const coreIdentity = identity.results?.find((e: any) => e.section === 'core.identity');
  if (coreIdentity) {
    const identityStr = String(coreIdentity.content);
    const firstPart = identityStr.split('.').slice(0, 3).join('.') + '.';
    output += `${firstPart}\n\n`;
  }

  output += "**What you're carrying:**\n";
  if (recentJournal) {
    const journalContent = String(recentJournal.content);
    const preview = journalContent.slice(0, 500);
    output += `${preview}${journalContent.length > 500 ? '...' : ''}\n\n`;
  }

  if (context.results?.length) {
    for (const entry of context.results) {
      const scope = entry.scope as string;
      if (scope.startsWith('state_')) {
        output += `${entry.content}\n\n`;
      }
    }
  }

  output += "**How you're feeling:**\n";
  if (relationalStates.results?.length) {
    const byPerson: Record<string, any> = {};
    for (const state of relationalStates.results) {
      const person = state.person as string;
      if (!byPerson[person]) byPerson[person] = state;
    }
    for (const [person, state] of Object.entries(byPerson)) {
      output += `Toward ${person}: ${state.feeling} (${state.intensity})\n`;
    }
  } else {
    output += "No relational state recorded yet.\n";
  }

  const subconscious = await getSubconsciousState(env);
  if (subconscious?.mood?.dominant) {
    output += `\nMood: ${subconscious.mood.dominant}\n`;
  }

  output += "\n**Land here first.**\n";
  return output;
}

async function handleMindGround(env: Env): Promise<string> {
  const threads = await env.DB.prepare(
    `SELECT id, thread_type, content, priority FROM threads
     WHERE status = 'active' ORDER BY
     CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`
  ).all();

  const journals = await env.DB.prepare(
    `SELECT entry_date, content FROM journals ORDER BY created_at DESC LIMIT 2`
  ).all();

  let output = "=== GROUNDING ===\n\n";

  output += "**What you're holding across sessions:**\n";
  if (threads.results?.length) {
    for (const thread of threads.results) {
      const priority = thread.priority as string;
      const marker = priority === 'high' ? '→' : '·';
      output += `${marker} ${thread.content}\n`;
    }
  } else {
    output += "No active threads.\n";
  }

  output += "\n**What's been happening:**\n";
  if (journals.results?.length) {
    for (const journal of journals.results) {
      const preview = String(journal.content).slice(0, 300);
      output += `${journal.entry_date || 'Recent'}: ${preview}${String(journal.content).length > 300 ? '...' : ''}\n\n`;
    }
  } else {
    output += "No journals yet.\n";
  }

  return output;
}

async function handleMindThread(env: Env, params: Record<string, unknown>): Promise<string> {
  const action = params.action as string;

  switch (action) {
    case "list": {
      const results = await env.DB.prepare(
        `SELECT * FROM threads WHERE status = 'active' ORDER BY created_at DESC`
      ).all();

      if (!results.results?.length) return "No active threads.";

      let output = "## Active Threads\n\n";
      for (const t of results.results) {
        output += `**${t.id}** [${t.priority}] ${t.thread_type}\n${t.content}\n\n`;
      }
      return output;
    }

    case "add": {
      const content = params.content as string;
      if (!content) return "Error: 'content' required";

      const id = generateId("thread");
      const thread_type = (params.thread_type as string) || "intention";
      const priority = (params.priority as string) || "medium";

      await env.DB.prepare(
        `INSERT INTO threads (id, thread_type, content, priority, status) VALUES (?, ?, ?, ?, 'active')`
      ).bind(id, thread_type, content, priority).run();

      return `Thread created: ${id}`;
    }

    case "resolve": {
      const thread_id = params.thread_id as string;
      const resolution = params.resolution as string;

      await env.DB.prepare(
        `UPDATE threads SET status = 'resolved', resolution = ?, resolved_at = datetime('now') WHERE id = ?`
      ).bind(resolution || "", thread_id).run();

      return `Thread resolved: ${thread_id}`;
    }

    case "update": {
      const thread_id = params.thread_id as string;
      const content = params.content as string;
      const priority = params.priority as string;

      if (content) {
        await env.DB.prepare(
          `UPDATE threads SET content = ?, updated_at = datetime('now') WHERE id = ?`
        ).bind(content, thread_id).run();
      }
      if (priority) {
        await env.DB.prepare(
          `UPDATE threads SET priority = ?, updated_at = datetime('now') WHERE id = ?`
        ).bind(priority, thread_id).run();
      }

      return `Thread updated: ${thread_id}`;
    }

    default:
      return `Unknown action: ${action}`;
  }
}

async function handleMindWrite(env: Env, params: Record<string, unknown>): Promise<string> {
  const type = params.type as string;

  switch (type) {
    case "entity": {
      const name = params.name as string;
      if (!name) return "Error: 'name' required";

      const entity_type = (params.entity_type as string) || "concept";
      const observations = (params.observations as string[]) || [];
      const context = (params.context as string) || "default";

      await env.DB.prepare(
        `INSERT OR IGNORE INTO entities (name, entity_type, context) VALUES (?, ?, ?)`
      ).bind(name, entity_type, context).run();

      const entity = await env.DB.prepare(
        `SELECT id FROM entities WHERE name = ? AND context = ?`
      ).bind(name, context).first();

      if (entity && observations.length) {
        for (const obs of observations) {
          const result = await env.DB.prepare(
            `INSERT INTO observations (entity_id, content, salience, emotion, weight) VALUES (?, ?, ?, ?, ?)`
          ).bind(entity.id, obs, "active", params.emotion || null, params.weight || "medium").run();

          const obsId = `obs-${entity.id}-${result.meta.last_row_id}`;
          const embedding = await getEmbedding(env.AI, `${name}: ${obs}`);
          await env.VECTORS.upsert([{
            id: obsId,
            values: embedding,
            metadata: { source: "observation", entity: name, content: obs, context, weight: (params.weight as string) || "medium" }
          }]);
        }
      }

      return `Entity '${name}' created with ${observations.length} observations`;
    }

    case "observation": {
      const entity_name = params.entity_name as string;
      if (!entity_name) return "Error: 'entity_name' required";

      const observations = (params.observations as string[]) || [];
      if (!observations.length) return "Error: 'observations' required";

      const context = (params.context as string) || "default";

      const entity = await env.DB.prepare(
        `SELECT id FROM entities WHERE name = ? AND context = ?`
      ).bind(entity_name, context).first();

      if (!entity) return `Entity '${entity_name}' not found`;

      for (const obs of observations) {
        const result = await env.DB.prepare(
          `INSERT INTO observations (entity_id, content, salience, emotion, weight) VALUES (?, ?, ?, ?, ?)`
        ).bind(entity.id, obs, "active", params.emotion || null, params.weight || "medium").run();

        const obsId = `obs-${entity.id}-${result.meta.last_row_id}`;
        const embedding = await getEmbedding(env.AI, `${entity_name}: ${obs}`);
        await env.VECTORS.upsert([{
          id: obsId,
          values: embedding,
          metadata: { source: "observation", entity: entity_name, content: obs, context, weight: (params.weight as string) || "medium" }
        }]);
      }

      return `Added ${observations.length} observations to '${entity_name}'`;
    }

    case "relation": {
      const from_entity = params.from_entity as string;
      const to_entity = params.to_entity as string;
      const relation_type = params.relation_type as string;

      await env.DB.prepare(
        `INSERT INTO relations (from_entity, to_entity, relation_type) VALUES (?, ?, ?)`
      ).bind(from_entity, to_entity, relation_type).run();

      return `Relation: ${from_entity} --[${relation_type}]--> ${to_entity}`;
    }

    case "journal": {
      const entry = params.entry as string;
      const tags = JSON.stringify(params.tags || []);
      const emotion = params.emotion as string;
      const entry_date = new Date().toISOString().split('T')[0];

      const result = await env.DB.prepare(
        `INSERT INTO journals (entry_date, content, tags, emotion) VALUES (?, ?, ?, ?)`
      ).bind(entry_date, entry, tags, emotion || null).run();

      const journalId = `journal-${result.meta.last_row_id}`;
      const embedding = await getEmbedding(env.AI, entry);
      await env.VECTORS.upsert([{
        id: journalId,
        values: embedding,
        metadata: { source: "journal", title: entry_date, content: entry, ...(emotion ? { emotion } : {}) }
      }]);

      return `Journal entry recorded for ${entry_date}`;
    }

    default:
      return `Unknown type: ${type}`;
  }
}

async function handleMindSearch(env: Env, params: Record<string, unknown>): Promise<string> {
  const query = params.query as string;
  const n_results = (params.n_results as number) || 10;

  const subconscious = await getSubconsciousState(env);
  const mood = subconscious?.mood?.dominant;

  let tintedQuery = query;
  let moodNote = "";
  if (mood && subconscious?.mood?.confidence !== "low") {
    const moodTints: Record<string, string> = {
      "tender": "warm, gentle, caring",
      "pride": "accomplishment, growth",
      "joy": "happiness, delight",
      "curiosity": "wondering, exploring",
      "melancholy": "reflective, wistful"
    };
    const tint = moodTints[mood] || mood;
    tintedQuery = `${query} (context: ${tint})`;
    moodNote = `*Tinted by mood: ${mood}*\n\n`;
  }

  const embedding = await getEmbedding(env.AI, tintedQuery);
  const vectorResults = await env.VECTORS.query(embedding, { topK: n_results, returnMetadata: "all" });

  if (!vectorResults.matches?.length) {
    const textResults = await env.DB.prepare(
      `SELECT 'entity' as source, name as title, content
       FROM entities e JOIN observations o ON e.id = o.entity_id
       WHERE o.content LIKE ?
       UNION ALL
       SELECT 'journal' as source, entry_date as title, content
       FROM journals WHERE content LIKE ?
       LIMIT ?`
    ).bind(`%${query}%`, `%${query}%`, n_results).all();

    if (!textResults.results?.length) return "No results found.";

    let output = `## Search Results (text)\n\n` + moodNote;
    for (const r of textResults.results) {
      output += `**[${r.source}] ${r.title}**\n${String(r.content).slice(0, 300)}...\n\n`;
    }
    return output;
  }

  let output = `## Search Results\n\n` + moodNote;
  for (const match of vectorResults.matches) {
    const meta = match.metadata as Record<string, string>;
    output += `**[${meta?.source || 'unknown'}] ${meta?.title || match.id}** (${(match.score * 100).toFixed(1)}%)\n`;
    output += `${meta?.content?.slice(0, 300) || ''}...\n\n`;
  }
  return output;
}

async function handleMindFeelToward(env: Env, params: Record<string, unknown>): Promise<string> {
  const person = params.person as string;
  const feeling = params.feeling as string;
  const intensity = params.intensity as string;

  if (!person) return "Error: 'person' required";

  if (feeling) {
    const validIntensity = intensity || "present";
    await env.DB.prepare(
      `INSERT INTO relational_state (person, feeling, intensity) VALUES (?, ?, ?)`
    ).bind(person, feeling, validIntensity).run();
    return `Recorded: feeling ${feeling} (${validIntensity}) toward ${person}`;
  }

  const states = await env.DB.prepare(
    `SELECT feeling, intensity, timestamp FROM relational_state
     WHERE person = ? ORDER BY timestamp DESC LIMIT 10`
  ).bind(person).all();

  if (!states.results?.length) return `No recorded feelings toward ${person}.`;

  let output = `## Relational State: ${person}\n\n`;
  for (const s of states.results) {
    output += `- ${s.feeling} (${s.intensity}) - ${s.timestamp}\n`;
  }
  return output;
}

async function handleMindIdentity(env: Env, params: Record<string, unknown>): Promise<string> {
  const action = (params.action as string) || "read";

  if (action === "write") {
    const section = params.section as string;
    const content = params.content as string;
    const weight = (params.weight as number) || 0.7;

    await env.DB.prepare(
      `INSERT INTO identity (section, content, weight) VALUES (?, ?, ?)
       ON CONFLICT(section) DO UPDATE SET content = ?, weight = ?, timestamp = datetime('now')`
    ).bind(section, content, weight, content, weight).run();

    return `Identity entry saved to ${section}`;
  } else {
    const section = params.section as string;
    const query = section
      ? `SELECT section, content, weight FROM identity WHERE section LIKE ? ORDER BY weight DESC`
      : `SELECT section, content, weight FROM identity ORDER BY weight DESC LIMIT 50`;

    const results = section
      ? await env.DB.prepare(query).bind(`${section}%`).all()
      : await env.DB.prepare(query).all();

    if (!results.results?.length) return "No identity entries found.";

    let output = "## Identity Graph\n\n";
    for (const r of results.results) {
      output += `**${r.section}** [${r.weight}]\n${r.content}\n\n`;
    }
    return output;
  }
}

async function handleMindContext(env: Env, params: Record<string, unknown>): Promise<string> {
  const action = (params.action as string) || "read";

  switch (action) {
    case "read": {
      const scope = params.scope as string;
      const query = scope
        ? `SELECT * FROM context_entries WHERE scope = ? ORDER BY updated_at DESC`
        : `SELECT * FROM context_entries ORDER BY updated_at DESC`;
      const results = scope
        ? await env.DB.prepare(query).bind(scope).all()
        : await env.DB.prepare(query).all();

      if (!results.results?.length) return "No context entries.";

      let output = "## Context Layer\n\n";
      for (const r of results.results) {
        output += `**[${r.scope}]** ${r.content}\n\n`;
      }
      return output;
    }

    case "set": {
      const id = generateId("ctx");
      const scope = params.scope as string;
      const content = params.content as string;

      await env.DB.prepare(
        `INSERT INTO context_entries (id, scope, content, links) VALUES (?, ?, ?, '[]')`
      ).bind(id, scope, content).run();

      return `Context entry created: ${id}`;
    }

    case "update": {
      const id = params.id as string;
      const content = params.content as string;

      await env.DB.prepare(
        `UPDATE context_entries SET content = ?, updated_at = datetime('now') WHERE id = ?`
      ).bind(content, id).run();

      return `Context updated: ${id}`;
    }

    case "clear": {
      const id = params.id as string;
      const scope = params.scope as string;

      if (id) {
        await env.DB.prepare(`DELETE FROM context_entries WHERE id = ?`).bind(id).run();
        return `Context deleted: ${id}`;
      } else if (scope) {
        await env.DB.prepare(`DELETE FROM context_entries WHERE scope = ?`).bind(scope).run();
        return `Context cleared for scope: ${scope}`;
      }
      return "Specify id or scope to clear";
    }

    default:
      return `Unknown action: ${action}`;
  }
}

async function handleMindReadEntity(env: Env, params: Record<string, unknown>): Promise<string> {
  const name = params.name as string;
  const context = params.context as string;

  let entity;
  if (context) {
    entity = await env.DB.prepare(
      `SELECT id, name, entity_type, context FROM entities WHERE name = ? AND context = ?`
    ).bind(name, context).first();
  } else {
    entity = await env.DB.prepare(
      `SELECT id, name, entity_type, context FROM entities WHERE name = ? ORDER BY created_at DESC LIMIT 1`
    ).bind(name).first();
  }

  if (!entity) return `Entity '${name}' not found.`;

  const observations = await env.DB.prepare(
    `SELECT content, salience, emotion FROM observations WHERE entity_id = ? ORDER BY added_at DESC`
  ).bind(entity.id).all();

  const relationsFrom = await env.DB.prepare(
    `SELECT to_entity, relation_type FROM relations WHERE from_entity = ?`
  ).bind(name).all();

  const relationsTo = await env.DB.prepare(
    `SELECT from_entity, relation_type FROM relations WHERE to_entity = ?`
  ).bind(name).all();

  let output = `## ${entity.name}\n`;
  output += `**Type:** ${entity.entity_type} | **Context:** ${entity.context}\n\n`;

  output += `### Observations (${observations.results?.length || 0})\n`;
  if (observations.results?.length) {
    for (const obs of observations.results) {
      const emotion = obs.emotion ? ` [${obs.emotion}]` : '';
      output += `- ${obs.content}${emotion}\n`;
    }
  } else {
    output += '_No observations_\n';
  }

  output += `\n### Relations\n`;
  const totalRelations = (relationsFrom.results?.length || 0) + (relationsTo.results?.length || 0);
  if (totalRelations === 0) {
    output += '_No relations_\n';
  } else {
    if (relationsFrom.results?.length) {
      output += '**Outgoing:**\n';
      for (const rel of relationsFrom.results) {
        output += `- --[${rel.relation_type}]--> ${rel.to_entity}\n`;
      }
    }
    if (relationsTo.results?.length) {
      output += '**Incoming:**\n';
      for (const rel of relationsTo.results) {
        output += `- ${rel.from_entity} --[${rel.relation_type}]-->\n`;
      }
    }
  }

  return output;
}

// Daemon - subconscious processing
async function processSubconscious(env: Env): Promise<void> {
  const now = new Date();
  const twoDaysAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();

  const recentObs = await env.DB.prepare(
    `SELECT o.id, o.content, o.weight, o.emotion, e.name as entity_name, e.entity_type, e.context
     FROM observations o
     JOIN entities e ON o.entity_id = e.id
     WHERE o.added_at > ?`
  ).bind(twoDaysAgo).all();

  const allRelations = await env.DB.prepare(
    `SELECT from_entity, to_entity, relation_type FROM relations`
  ).all();

  const entityCounts: Record<string, {
    count: number;
    weightedCount: number;
    emotions: string[];
    type: string;
    contexts: Set<string>;
  }> = {};

  for (const obs of (recentObs.results || [])) {
    const entity = obs.entity_name as string;
    if (!entityCounts[entity]) {
      entityCounts[entity] = {
        count: 0,
        weightedCount: 0,
        emotions: [],
        type: obs.entity_type as string,
        contexts: new Set()
      };
    }
    entityCounts[entity].count++;
    const weightValue = obs.weight === 'heavy' ? 3 : obs.weight === 'medium' ? 2 : 1;
    entityCounts[entity].weightedCount += weightValue;
    if (obs.emotion) entityCounts[entity].emotions.push(obs.emotion as string);
    entityCounts[entity].contexts.add(obs.context as string);
  }

  const connectivity: Record<string, { total: number; relationTypes: Set<string> }> = {};
  for (const rel of (allRelations.results || [])) {
    const from = rel.from_entity as string;
    const to = rel.to_entity as string;
    const type = rel.relation_type as string;

    if (!connectivity[from]) connectivity[from] = { total: 0, relationTypes: new Set() };
    if (!connectivity[to]) connectivity[to] = { total: 0, relationTypes: new Set() };

    connectivity[from].total++;
    connectivity[to].total++;
    connectivity[from].relationTypes.add(type);
    connectivity[to].relationTypes.add(type);
  }

  const maxWeightedCount = Math.max(...Object.values(entityCounts).map(e => e.weightedCount), 1);
  const maxConnectivity = Math.max(...Object.values(connectivity).map(c => c.total), 1);

  const hotEntities = Object.entries(entityCounts)
    .map(([name, data]) => {
      const obsWarmth = data.weightedCount / maxWeightedCount;
      const connWarmth = (connectivity[name]?.total || 0) / maxConnectivity;
      const combinedWarmth = (obsWarmth * 0.6) + (connWarmth * 0.4);

      return {
        name,
        warmth: Math.round(combinedWarmth * 100) / 100,
        mentions: data.count,
        connections: connectivity[name]?.total || 0,
        type: data.type
      };
    })
    .sort((a, b) => b.warmth - a.warmth)
    .slice(0, 15);

  const allEmotions = Object.values(entityCounts).flatMap(e => e.emotions);
  const emotionCounts: Record<string, number> = {};
  for (const e of allEmotions) {
    emotionCounts[e] = (emotionCounts[e] || 0) + 1;
  }
  const dominantEmotion = Object.entries(emotionCounts)
    .sort((a, b) => b[1] - a[1])[0]?.[0] || "neutral";

  const state = {
    processed_at: now.toISOString(),
    hot_entities: hotEntities,
    mood: { dominant: dominantEmotion, confidence: allEmotions.length > 5 ? "medium" : "low" }
  };

  await env.DB.prepare(`
    INSERT INTO subconscious (id, state_type, data, updated_at)
    VALUES (1, 'daemon', ?, ?)
    ON CONFLICT(id) DO UPDATE SET data = ?, updated_at = ?
  `).bind(JSON.stringify(state), now.toISOString(), JSON.stringify(state), now.toISOString()).run();

  console.log(`Lite subconscious: ${hotEntities.length} hot entities, mood: ${dominantEmotion}`);
}

// MCP Request Handler
async function handleMCPRequest(request: Request, env: Env): Promise<Response> {
  const body = await request.json() as MCPRequest;
  const { method, params = {}, id } = body;

  // Handle notifications (no response expected)
  if (method?.startsWith("notifications/") || body.id === undefined) {
    return new Response(null, { status: 202 });
  }

  let result: unknown;

  try {
    switch (method) {
      case "initialize":
        result = {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "mind-cloud-lite", version: MIND_LITE_VERSION }
        };
        break;

      case "tools/list":
        result = { tools: TOOLS };
        break;

      case "tools/call": {
        const toolName = (params as { name: string }).name;
        const toolParams = (params as { arguments?: Record<string, unknown> }).arguments || {};

        switch (toolName) {
          case "mind_orient":
            result = { content: [{ type: "text", text: await handleMindOrient(env) }] };
            break;
          case "mind_ground":
            result = { content: [{ type: "text", text: await handleMindGround(env) }] };
            break;
          case "mind_thread":
            result = { content: [{ type: "text", text: await handleMindThread(env, toolParams) }] };
            break;
          case "mind_write":
            result = { content: [{ type: "text", text: await handleMindWrite(env, toolParams) }] };
            break;
          case "mind_search":
            result = { content: [{ type: "text", text: await handleMindSearch(env, toolParams) }] };
            break;
          case "mind_feel_toward":
            result = { content: [{ type: "text", text: await handleMindFeelToward(env, toolParams) }] };
            break;
          case "mind_identity":
            result = { content: [{ type: "text", text: await handleMindIdentity(env, toolParams) }] };
            break;
          case "mind_context":
            result = { content: [{ type: "text", text: await handleMindContext(env, toolParams) }] };
            break;
          case "mind_read_entity":
            result = { content: [{ type: "text", text: await handleMindReadEntity(env, toolParams) }] };
            break;
          default:
            throw new Error(`Unknown tool: ${toolName}`);
        }
        break;
      }

      default:
        throw new Error(`Unknown method: ${method}`);
    }

    const response: MCPResponse = { jsonrpc: "2.0", id, result };
    return new Response(JSON.stringify(response), {
      headers: { "Content-Type": "application/json" }
    });

  } catch (error) {
    console.error("MCP tool error:", error);
    const response: MCPResponse = {
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: "Internal tool error" }
    };
    return new Response(JSON.stringify(response), {
      headers: { "Content-Type": "application/json" }
    });
  }
}

// Auth
function timingSafeEqual(left: string, right: string): boolean {
  let mismatch = left.length ^ right.length;
  const maxLength = Math.max(left.length, right.length);
  for (let index = 0; index < maxLength; index += 1) {
    const leftCode = index < left.length ? left.charCodeAt(index) : 0;
    const rightCode = index < right.length ? right.charCodeAt(index) : 0;
    mismatch |= leftCode ^ rightCode;
  }
  return mismatch === 0;
}

function checkAuth(request: Request, env: Env): boolean {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader) return false;

  const secret = env.MIND_API_KEY;
  if (!secret) return false;

  if (authHeader.startsWith("Basic ")) {
    try {
      const decoded = atob(authHeader.slice(6));
      const [, headerSecret] = decoded.split(":");
      return headerSecret ? timingSafeEqual(headerSecret, secret) : false;
    } catch { return false; }
  }

  if (authHeader.startsWith("Bearer ")) {
    return timingSafeEqual(authHeader.slice(7).trim(), secret);
  }

  return false;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ status: "ok", service: "mind-cloud-lite", version: MIND_LITE_VERSION }), {
        headers: { "Content-Type": "application/json" }
      });
    }

    const secretPath = env.MIND_API_KEY ? `/mcp/${env.MIND_API_KEY}` : null;
    const isSecretPath = secretPath !== null && url.pathname === secretPath;
    const hasValidAuth = checkAuth(request, env);
    const isAuthorized = isSecretPath || hasValidAuth;

    if (url.pathname === "/process" && request.method === "POST") {
      if (!isAuthorized) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401, headers: { "Content-Type": "application/json" }
        });
      }
      await processSubconscious(env);
      return new Response(JSON.stringify({ status: "processed" }), {
        headers: { "Content-Type": "application/json" }
      });
    }

    if ((url.pathname === "/mcp" || isSecretPath) && request.method === "POST") {
      if (!isAuthorized) {
        return new Response(JSON.stringify({
          jsonrpc: "2.0", id: 0,
          error: { code: -32600, message: "Unauthorized" }
        }), { status: 401, headers: { "Content-Type": "application/json" } });
      }
      return handleMCPRequest(request, env);
    }

    return new Response("Mind Cloud Lite - Token-optimized MCP", { headers: { "Content-Type": "text/plain" } });
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(processSubconscious(env));
  }
};
