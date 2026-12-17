use std::path::PathBuf;
use tauri::Context;

const PRODUCTION_ID: &str = "com.luminadesk.desktop";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum EnvironmentKind {
    Development,
    Staging,
    #[default]
    Production,
}

impl EnvironmentKind {
    pub const fn name(self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Staging => "staging",
            Self::Production => "production",
        }
    }

    pub const fn dropbox_file(self) -> &'static str {
        match self {
            Self::Development => "/luminadesk-sync-dev.json",
            Self::Staging => "/luminadesk-sync-staging.json",
            Self::Production => "/luminadesk-sync.json",
        }
    }

    pub const fn dropbox_folder_name(self) -> &'static str {
        match self {
            Self::Development => "LuminaDesk-Dev",
            Self::Staging => "LuminaDesk-Staging",
            Self::Production => "LuminaDesk",
        }
    }
}

pub struct Environment {
    pub kind: EnvironmentKind,
    pub product_name: &'static str,
    folder: &'static str,
    pub database: &'static str,
    pub ghost_shortcut: &'static str,
}

impl Environment {
    pub fn configure<R: tauri::Runtime>(context: &mut Context<R>) -> Self {
        let config = context.config_mut();
        // A plain debug launch must also use its own WebKit profile and instance lock.
        if cfg!(debug_assertions) && config.identifier == PRODUCTION_ID {
            config.identifier = "com.luminadesk.desktop.dev".into();
        }

        let environment = match config.identifier.as_str() {
            "com.luminadesk.desktop.dev" => Self {
                kind: EnvironmentKind::Development,
                product_name: "LuminaDesk Dev",
                folder: "LuminaDesk-Dev",
                database: "luminadesk-dev.sqlite",
                ghost_shortcut: "Alt+Shift+D",
            },
            "com.luminadesk.desktop.staging" => Self {
                kind: EnvironmentKind::Staging,
                product_name: "LuminaDesk Staging",
                folder: "LuminaDesk-Staging",
                database: "luminadesk-staging.sqlite",
                ghost_shortcut: "Alt+Shift+S",
            },
            PRODUCTION_ID => Self {
                kind: EnvironmentKind::Production,
                product_name: "LuminaDesk",
                folder: "LuminaDesk",
                database: "luminadesk.sqlite",
                ghost_shortcut: "Alt+Shift+G",
            },
            identifier => panic!("unknown LuminaDesk identifier: {identifier}"),
        };

        if let Some(expected) = option_env!("LUMINA_ENV") {
            assert_eq!(
                expected, environment.kind.name(),
                "LUMINA_ENV must match the Tauri configuration identifier"
            );
        }

        for window in &mut config.app.windows {
            window.title = window.title.replace("LuminaDesk", environment.product_name);
        }
        config.product_name = Some(environment.product_name.into());
        context.package_info_mut().name = environment.product_name.into();
        environment
    }

    pub fn data_dir(&self) -> PathBuf {
        if let Some(config) = std::env::var_os("XDG_CONFIG_HOME").filter(|path| !path.is_empty()) {
            return PathBuf::from(config).join(self.folder);
        }
        if let Some(home) = std::env::var_os("HOME").filter(|path| !path.is_empty()) {
            return PathBuf::from(home).join(".config").join(self.folder);
        }
        PathBuf::from(self.folder)
    }
}
