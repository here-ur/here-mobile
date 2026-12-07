import { Image, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

// Initial launch screen only. Authentication and conversation flows come next.
export default function WelcomeScreen() {
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>Here</Text>
        <Image source={require('../../assets/cat.png')} style={styles.cat} accessibilityLabel="Here의 고양이" />
        <Text style={styles.message}>곧 만나요.</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F7F5EF' },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 24 },
  title: { fontSize: 36, fontWeight: '600', letterSpacing: -1, color: '#252521' },
  cat: { width: 240, height: 240, resizeMode: 'contain' },
  message: { fontSize: 17, lineHeight: 26, color: '#62625B' },
});
