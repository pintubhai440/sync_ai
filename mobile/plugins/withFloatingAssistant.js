const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
  withStringsXml,
} = require('expo/config-plugins');

const FLOATING_PACKAGE_DIR = 'com/syncai/coordinator/floating';
const KOTLIN_FILES = [
  'FloatingAssistantModule.kt',
  'FloatingAssistantPackage.kt',
  'FloatingBubbleService.kt',
  'ScreenTextAccessibilityService.kt',
];

function ensurePermission(manifest, permName) {
  manifest['uses-permission'] = manifest['uses-permission'] || [];
  const exists = manifest['uses-permission'].some(
    (item) => item?.$?.['android:name'] === permName
  );
  if (!exists) {
    manifest['uses-permission'].push({ $: { 'android:name': permName } });
  }
}

module.exports = function withFloatingAssistant(config) {
  config = withStringsXml(config, (cfg) => {
    const strings = cfg.modResults.resources.string || [];
    const key = 'sync_ai_accessibility_description';
    if (!strings.some((s) => s?.$?.name === key)) {
      strings.push({
        $: { name: key },
        _: 'Reads visible screen message text ONLY when you explicitly tap the Sync AI floating bubble.',
      });
    }
    cfg.modResults.resources.string = strings;
    return cfg;
  });

  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    ensurePermission(manifest, 'android.permission.SYSTEM_ALERT_WINDOW');
    ensurePermission(manifest, 'android.permission.FOREGROUND_SERVICE');
    ensurePermission(manifest, 'android.permission.FOREGROUND_SERVICE_SPECIAL_USE');

    const app = manifest.application?.[0];
    if (app) {
      app.service = app.service || [];

      const bubbleClass = 'com.syncai.coordinator.floating.FloatingBubbleService';
      if (!app.service.some((s) => s?.$?.['android:name'] === bubbleClass)) {
        app.service.push({
          $: {
            'android:name': bubbleClass,
            'android:enabled': 'true',
            'android:exported': 'false',
            'android:foregroundServiceType': 'specialUse',
          },
          property: [
            {
              $: {
                'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
                'android:value': 'On-demand floating AI scheduling bubble overlay',
              },
            },
          ],
        });
      }

      const accClass = 'com.syncai.coordinator.floating.ScreenTextAccessibilityService';
      if (!app.service.some((s) => s?.$?.['android:name'] === accClass)) {
        app.service.push({
          $: {
            'android:name': accClass,
            'android:label': 'Sync AI Screen Reader',
            'android:permission': 'android.permission.BIND_ACCESSIBILITY_SERVICE',
            'android:exported': 'true',
          },
          'intent-filter': [
            {
              action: [{ $: { 'android:name': 'android.accessibilityservice.AccessibilityService' } }],
            },
          ],
          'meta-data': [
            {
              $: {
                'android:name': 'android.accessibilityservice',
                'android:resource': '@xml/accessibility_service_config',
              },
            },
          ],
        });
      }
    }

    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    const importLine = 'import com.syncai.coordinator.floating.FloatingAssistantPackage';

    if (!contents.includes(importLine)) {
      if (cfg.modResults.language === 'kt') {
        contents = contents.replace(
          /^(package\s+[^\r\n]+)/m,
          `$1\n\n${importLine}`
        );
      } else {
        contents = contents.replace(
          /^(package\s+[^\r\n]+;)/m,
          `$1\n\n${importLine};`
        );
      }
    }

    if (!contents.includes('FloatingAssistantPackage()')) {
      if (contents.includes('// add(MyReactNativePackage())')) {
        contents = contents.replace(
          '// add(MyReactNativePackage())',
          'add(FloatingAssistantPackage())'
        );
      } else {
        contents = contents.replace(
          /PackageList\(this\)\.packages\.apply\s*\{/,
          'PackageList(this).packages.apply {\n              add(FloatingAssistantPackage())'
        );
      }
    }

    cfg.modResults.contents = contents;
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const platformRoot = cfg.modRequest.platformProjectRoot;
      const sourceDir = path.join(projectRoot, 'native-android', 'floating-assistant');

      const javaDestDir = path.join(
        platformRoot,
        'app',
        'src',
        'main',
        'java',
        FLOATING_PACKAGE_DIR
      );
      fs.mkdirSync(javaDestDir, { recursive: true });

      for (const fileName of KOTLIN_FILES) {
        fs.copyFileSync(path.join(sourceDir, fileName), path.join(javaDestDir, fileName));
      }

      const xmlDestDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'xml');
      fs.mkdirSync(xmlDestDir, { recursive: true });
      fs.copyFileSync(
        path.join(sourceDir, 'accessibility_service_config.xml'),
        path.join(xmlDestDir, 'accessibility_service_config.xml')
      );

      return cfg;
    },
  ]);

  return config;
};
