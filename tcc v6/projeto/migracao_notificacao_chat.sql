IF COL_LENGTH(N'dbo.NOTIFICACAO', N'conversa_contato_id') IS NULL
    ALTER TABLE dbo.NOTIFICACAO ADD conversa_contato_id BIGINT NULL;

IF NOT EXISTS (
    SELECT 1
    FROM sys.foreign_keys
    WHERE parent_object_id = OBJECT_ID(N'dbo.NOTIFICACAO')
      AND name = N'FK_notificacao_conversa_contato'
)
    ALTER TABLE dbo.NOTIFICACAO
        ADD CONSTRAINT FK_notificacao_conversa_contato
        FOREIGN KEY (conversa_contato_id) REFERENCES dbo.CONVERSA_CONTATO(id);
