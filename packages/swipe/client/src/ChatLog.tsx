import { useRef } from 'react';
import { Image, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import type { ChatMessage } from './chatSession';
import { scaledSize } from './textScale';
import { useFontScale } from './useFontScale';

const LOG_HEIGHT = 64;
// The log scrolls, so past this text size the rest of the pill keeps the room.
const LOG_MAX_SCALE = 2;

type ChatLogProps = {
  messages: ChatMessage[];
};

export function ChatLog({ messages }: ChatLogProps) {
  const fontScale = useFontScale();
  const chatRef = useRef<ScrollViewInstance>(null);
  if (messages.length === 0) return null;
  return (
    <ScrollView
      nestedScrollEnabled
      ref={chatRef}
      style={{ maxHeight: scaledSize(LOG_HEIGHT, Math.min(fontScale, LOG_MAX_SCALE)) }}
      contentContainerStyle={styles.chatContent}
      testID="chat-log"
      keyboardShouldPersistTaps="handled"
      onContentSizeChange={() => chatRef.current?.scrollToEnd({ animated: false })}
    >
      {messages.map((message) => (
        <View
          key={message.id}
          style={[styles.bubble, message.role === 'user' ? styles.userBubble : styles.assistantBubble]}
        >
          {message.imageUri ? <Image source={{ uri: message.imageUri }} style={styles.bubbleImage} /> : null}
          <Text
            accessibilityLabel={`${message.role === 'user' ? 'You' : 'Swipe'}: ${message.text}`}
            style={message.role === 'user' ? styles.userText : styles.assistantText}
          >
            {message.text}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chatContent: {
    gap: 6,
    paddingVertical: 2,
  },
  bubble: {
    maxWidth: '92%',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    gap: 6,
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: '#FF5A1F',
  },
  assistantBubble: {
    alignSelf: 'flex-start',
    backgroundColor: '#1F2937',
  },
  userText: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  assistantText: {
    color: '#E5E7EB',
    fontSize: 12,
  },
  bubbleImage: {
    width: 40,
    height: 40,
    borderRadius: 8,
  },
});
