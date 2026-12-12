IF COL_LENGTH(N'dbo.USUARIO', N'foto_perfil_url') IS NULL
    ALTER TABLE dbo.USUARIO ADD foto_perfil_url VARCHAR(500) NULL;
