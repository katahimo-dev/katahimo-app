-- アプリから活動記録(日報・事故報告)の DELETE を外す。
-- care_records_guard は確定済み(locked)の削除しか止めないため、DELETE があると提出済みで未編集の記録を消して
-- 同じ ID で本文を差し替えられ、care_record_revisions に履歴が残らない(改ざんの跡が消える)。
-- アプリのコードは記録を消さない。テナントの消去は所有者の platform.purge_tenant() が行う
REVOKE DELETE ON "care_records" FROM katahimo_app;
