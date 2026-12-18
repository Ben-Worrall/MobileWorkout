import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

// Native Android rest alarm (see android/src/main/java/expo/modules/restalarm). null on other platforms or old builds.
export default Platform.OS === 'android' ? requireOptionalNativeModule('RestAlarm') : null;
