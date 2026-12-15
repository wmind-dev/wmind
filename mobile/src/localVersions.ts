import type { WmindDocument } from '@/editor/model/types';
import type { Storage } from './library';
import { decodeMap } from './documents';

const defaultKeep = 10;
const maxBytes = 64 * 1024 * 1024;
const pageSize = 12;
export const retentionValue = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 30 ? value : undefined;
export type LocalVersion = { rev: number; title: string; updated: number; bytes: number };
type Identity = { server: string; uid: string };

export function installLocalVersions(db: Storage) {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS local_map_versions(
      map_key TEXT NOT NULL, rev INTEGER NOT NULL, title TEXT NOT NULL, updated INTEGER NOT NULL,
      bytes INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(map_key, rev)
    );
    CREATE TABLE IF NOT EXISTS local_map_history_config(
      id INTEGER PRIMARY KEY CHECK(id=1), retention INTEGER NOT NULL CHECK(retention BETWEEN 1 AND 30)
    );
    CREATE TABLE IF NOT EXISTS local_map_history_site(
      server TEXT NOT NULL, owner TEXT NOT NULL, retention INTEGER NOT NULL CHECK(retention BETWEEN 1 AND 30),
      PRIMARY KEY(server, owner)
    );
    INSERT INTO local_map_history_config(id, retention) VALUES(1, ${defaultKeep})
      ON CONFLICT(id) DO UPDATE SET retention=excluded.retention;
    CREATE TRIGGER IF NOT EXISTS keep_mobile_local_versions
      AFTER UPDATE OF title, body ON maps
      FOR EACH ROW WHEN OLD.rev < NEW.rev AND (
        OLD.title <> NEW.title OR (
          OLD.body <> NEW.body AND
          json_remove(OLD.body, '$.viewState', '$.meta.updatedAt') <>
          json_remove(NEW.body, '$.viewState', '$.meta.updatedAt')
        )
      )
      BEGIN
        INSERT INTO local_map_versions(map_key,rev,title,updated,bytes,body)
          VALUES(OLD.key,OLD.rev,OLD.title,OLD.updated,length(CAST(OLD.body AS BLOB)),OLD.body);
        DELETE FROM local_map_versions WHERE map_key=OLD.key AND rev IN (
          SELECT rev FROM (
            SELECT rev, row_number() OVER (ORDER BY rev DESC) AS ordinal,
              sum(bytes) OVER (ORDER BY rev DESC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS used
            FROM local_map_versions WHERE map_key=OLD.key
          ) WHERE ordinal > (SELECT retention FROM local_map_history_config WHERE id=1) OR used > ${maxBytes}
        );
      END;
    CREATE TRIGGER IF NOT EXISTS delete_mobile_local_versions AFTER DELETE ON maps FOR EACH ROW
      BEGIN DELETE FROM local_map_versions WHERE map_key=OLD.key; END;
  `);
  let account: Identity | undefined;
  function useSite(next?: Identity) {
    account = next;
    const saved = next && db.getFirstSync<{ retention: number }>(
      'SELECT retention FROM local_map_history_site WHERE server=? AND owner=?', next.server, next.uid);
    db.runSync('UPDATE local_map_history_config SET retention=? WHERE id=1', retentionValue(saved?.retention) ?? defaultKeep);
  }
  function updateSite(identity: Identity, value: unknown) {
    const keep = retentionValue(value);
    if (!keep || !account || account.server !== identity.server || account.uid !== identity.uid) return false;
    db.runSync(`INSERT INTO local_map_history_site(server,owner,retention) VALUES(?,?,?)
      ON CONFLICT(server,owner) DO UPDATE SET retention=excluded.retention`, identity.server, identity.uid, keep);
    useSite(account);
    return true;
  }
  function list(key: string, page: number) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 3) throw Error('conflict');
    const items = db.getAllSync<LocalVersion>('SELECT rev,title,updated,bytes FROM local_map_versions WHERE map_key=? ORDER BY rev DESC LIMIT ? OFFSET ?',
      key, pageSize + 1, (page - 1) * pageSize);
    const current = db.getFirstSync<{ rev: number }>('SELECT rev FROM maps WHERE key=?', key);
    const retention = db.getFirstSync<{ retention: number }>('SELECT retention FROM local_map_history_config WHERE id=1');
    return { items: items.slice(0, pageSize), more: items.length > pageSize,
      currentRev: current?.rev, retention: retentionValue(retention?.retention) ?? defaultKeep };
  }
  function read(key: string, rev: number): WmindDocument {
    const result = db.getFirstSync<{ body: string }>('SELECT body FROM local_map_versions WHERE map_key=? AND rev=?', key, rev);
    if (!result) throw Error('missingMap');
    const parsed = decodeMap(result.body);
    if (parsed.warnings.length) throw Error('unsupported');
    return parsed.document;
  }
  return { list, read, useSite, updateSite };
}
