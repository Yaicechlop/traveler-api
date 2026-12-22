from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_host: str = "127.0.0.1"
    app_port: int = 4567

    db_host: str = "127.0.0.1"
    db_port: int = 5432
    db_name: str = "travel_planner"
    db_user: str = "postgres"
    db_password: str = ""
    db_pool_min: int = 2
    db_pool_max: int = 20
    auto_init_schema: bool = True

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def database_dsn(self) -> str:
        if self.db_password:
            return (
                f"postgresql://{self.db_user}:{self.db_password}"
                f"@{self.db_host}:{self.db_port}/{self.db_name}"
            )
        return f"postgresql://{self.db_user}@{self.db_host}:{self.db_port}/{self.db_name}"


settings = Settings()
