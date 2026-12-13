# Keep Capacitor core & custom native bridge plugins intact under R8
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * {
    *;
}
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
-keep class com.petshophanoi.hr.MainActivity { *; }
-keep class com.petshophanoi.hr.ota.** { *; }
-keep class com.petshophanoi.hr.web.** { *; }
-keep class com.petshophanoi.hr.integrity.** { *; }
-keep class com.petshophanoi.hr.push.** { *; }
-keep class com.getcapacitor.** { *; }
-dontwarn org.apache.cordova.**
-dontwarn com.google.firebase.**
