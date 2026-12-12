IF OBJECT_ID(N'dbo.CONVERSA_CONTATO', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CONVERSA_CONTATO (
        id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        animal_id INT NOT NULL,
        usuario_1_id INT NOT NULL,
        usuario_2_id INT NOT NULL,
        criado_em DATETIME2 NOT NULL CONSTRAINT DF_CONVERSA_CONTATO_criado_em DEFAULT SYSUTCDATETIME(),
        atualizado_em DATETIME2 NOT NULL CONSTRAINT DF_CONVERSA_CONTATO_atualizado_em DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_CONVERSA_CONTATO_ANIMAL FOREIGN KEY (animal_id) REFERENCES dbo.ANIMAL(id),
        CONSTRAINT FK_CONVERSA_CONTATO_USUARIO_1 FOREIGN KEY (usuario_1_id) REFERENCES dbo.USUARIO(id),
        CONSTRAINT FK_CONVERSA_CONTATO_USUARIO_2 FOREIGN KEY (usuario_2_id) REFERENCES dbo.USUARIO(id),
        CONSTRAINT CK_CONVERSA_CONTATO_PARTICIPANTES CHECK (usuario_1_id < usuario_2_id),
        CONSTRAINT UQ_CONVERSA_CONTATO_ANIMAL_PARTICIPANTES UNIQUE (animal_id, usuario_1_id, usuario_2_id)
    );
END;

IF OBJECT_ID(N'dbo.MENSAGEM_CONTATO', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.MENSAGEM_CONTATO (
        id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        conversa_id BIGINT NOT NULL,
        usuario_id INT NOT NULL,
        mensagem NVARCHAR(500) NOT NULL,
        lida BIT NOT NULL CONSTRAINT DF_MENSAGEM_CONTATO_lida DEFAULT 0,
        enviada_em DATETIME2 NOT NULL CONSTRAINT DF_MENSAGEM_CONTATO_enviada_em DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_MENSAGEM_CONTATO_CONVERSA FOREIGN KEY (conversa_id) REFERENCES dbo.CONVERSA_CONTATO(id),
        CONSTRAINT FK_MENSAGEM_CONTATO_USUARIO FOREIGN KEY (usuario_id) REFERENCES dbo.USUARIO(id),
        CONSTRAINT CK_MENSAGEM_CONTATO_PREDEFINIDA CHECK (mensagem IN (
            N'O animal foi encontrado ferido',
            N'O animal está bem, sob meus cuidados',
            N'Encontrei um animal parecido, vou mandar foto',
            N'Onde exatamente o animal foi encontrado?',
            N'Podemos marcar um ponto de encontro?',
            N'Estou indo até o local agora',
            N'Preciso de ajuda urgente',
            N'Vou levar o animal ao veterinário'
        ))
    );

END;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'dbo.MENSAGEM_CONTATO')
      AND name = N'IX_MENSAGEM_CONTATO_CONVERSA_DATA'
)
    CREATE INDEX IX_MENSAGEM_CONTATO_CONVERSA_DATA
        ON dbo.MENSAGEM_CONTATO (conversa_id, enviada_em, id);

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'dbo.CONVERSA_CONTATO')
      AND name = N'IX_CONVERSA_CONTATO_USUARIO_1'
)
    CREATE INDEX IX_CONVERSA_CONTATO_USUARIO_1
        ON dbo.CONVERSA_CONTATO (usuario_1_id, atualizado_em DESC)
        INCLUDE (usuario_2_id, animal_id);

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'dbo.CONVERSA_CONTATO')
      AND name = N'IX_CONVERSA_CONTATO_USUARIO_2'
)
    CREATE INDEX IX_CONVERSA_CONTATO_USUARIO_2
        ON dbo.CONVERSA_CONTATO (usuario_2_id, atualizado_em DESC)
        INCLUDE (usuario_1_id, animal_id);
