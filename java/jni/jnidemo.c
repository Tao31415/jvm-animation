#include <jni.h>
#include <string.h>

static JavaVM *g_vm;
static jint    g_calls;

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *reserved) {
    g_vm = vm;
    return JNI_VERSION_1_8;
}

JNIEXPORT void JNICALL JNI_OnUnload(JavaVM *vm, void *reserved) {
    g_vm = NULL;
}

JNIEXPORT jint JNICALL Java_JniDemo_nativeAdd(JNIEnv *env, jclass c, jint a, jint b) {
    g_calls++;
    return a + b;
}

JNIEXPORT jstring JNICALL Java_JniDemo_nativeUpper(JNIEnv *env, jclass c, jstring s) {
    const char *u = (*env)->GetStringUTFChars(env, s, NULL);
    if (u == NULL) return NULL;

    jsize  n = (*env)->GetStringUTFLength(env, s);
    char   out[128];
    jsize  i, lim = n < (jsize)(sizeof out - 1) ? n : (jsize)(sizeof out - 1);

    for (i = 0; i < lim; i++) {
        char ch = u[i];
        out[i] = (char)((ch >= 'a' && ch <= 'z') ? ch - 32 : ch);
    }
    out[lim] = '\0';

    (*env)->ReleaseStringUTFChars(env, s, u);
    return (*env)->NewStringUTF(env, out);
}
