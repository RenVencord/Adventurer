/*
 * Adventurer's stand-in for a game executable.
 *
 * The companion app copies this program into a game folder under the game's executable name.
 * Discord treats any process that owns a window as that game and sends the executable's path and
 * a fingerprint of its file with every quest heartbeat, so all the program has to do is keep one
 * small window open until it is closed or killed.
 *
 * It depends on nothing but the system libraries of the platform: the Win32 API on Windows, and
 * Xlib loaded at run time on Linux. A Linux session without an X display (and so without a way to
 * show a window) still gets a detectable process, because Discord also scans /proc there.
 */

#define WINDOW_TITLE "Game Running"
#define WINDOW_TEXT "Discord Quest is running..."

#ifdef _WIN32

/* Makes the resource macros expand to the wide strings the W functions below take. */
#define UNICODE
#define _UNICODE
#include <windows.h>

static LRESULT CALLBACK window_procedure(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    if (message == WM_DESTROY) {
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(window, message, wparam, lparam);
}

int WINAPI WinMain(HINSTANCE instance, HINSTANCE previous, LPSTR command_line, int show_command) {
    (void)previous;
    (void)command_line;
    (void)show_command;

    WNDCLASSEXW window_class;
    ZeroMemory(&window_class, sizeof(window_class));
    window_class.cbSize = sizeof(window_class);
    window_class.style = CS_HREDRAW | CS_VREDRAW;
    window_class.lpfnWndProc = window_procedure;
    window_class.hInstance = instance;
    window_class.hCursor = LoadCursorW(NULL, IDC_ARROW);
    window_class.hIcon = LoadIconW(NULL, IDI_APPLICATION);
    window_class.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
    window_class.lpszClassName = L"AdventurerStubWindow";
    if (!RegisterClassExW(&window_class)) return 1;

    /* Discord skips windows that are hidden or flagged as tool windows, so this is an ordinary one. */
    HWND window = CreateWindowExW(0, window_class.lpszClassName, L"" WINDOW_TITLE,
                                  WS_OVERLAPPEDWINDOW & ~WS_MAXIMIZEBOX & ~WS_THICKFRAME,
                                  CW_USEDEFAULT, CW_USEDEFAULT, 260, 110, NULL, NULL, instance, NULL);
    if (window == NULL) return 1;

    HWND label = CreateWindowExW(0, L"STATIC", L"" WINDOW_TEXT, WS_CHILD | WS_VISIBLE | SS_CENTER,
                                 0, 20, 244, 22, window, NULL, instance, NULL);
    SendMessageW(label, WM_SETFONT, (WPARAM)GetStockObject(DEFAULT_GUI_FONT), TRUE);
    ShowWindow(window, SW_SHOW);
    UpdateWindow(window);

    MSG message;
    while (GetMessageW(&message, NULL, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    return (int)message.wParam;
}

#else

#include <dlfcn.h>
#include <signal.h>
#include <stddef.h>
#include <unistd.h>

typedef struct _XDisplay Display;
typedef unsigned long XID;
typedef XID Window;
typedef XID Atom;
typedef XID Font;
typedef XID Drawable;
typedef struct _XGC *GC;

/* Values from Xlib's headers, repeated here so no X11 development package is needed to build. */
#define XA_CARDINAL 6
#define PROP_MODE_REPLACE 0
#define EXPOSE_EVENT 12
#define CLIENT_MESSAGE_EVENT 33
#define EXPOSURE_MASK (1L << 15)

/* XEvent is a union whose largest member is 24 longs. */
typedef long XEvent[24];

/* The fields of XClientMessageEvent as far as this program reads them. */
typedef struct {
    int type;
    long serial;
    int send_event;
    Display *display;
    Window window;
    Atom message_type;
    int format;
    long data[5];
} XClientMessage;

static struct {
    Display *(*open_display)(const char *);
    int (*close_display)(Display *);
    Window (*default_root_window)(Display *);
    Window (*create_simple_window)(Display *, Window, int, int, unsigned int, unsigned int,
                                   unsigned int, unsigned long, unsigned long);
    int (*map_window)(Display *, Window);
    int (*store_name)(Display *, Window, const char *);
    Atom (*intern_atom)(Display *, const char *, int);
    int (*change_property)(Display *, Window, Atom, Atom, int, int, const unsigned char *, int);
    int (*set_wm_protocols)(Display *, Window, Atom *, int);
    int (*select_input)(Display *, Window, long);
    int (*flush)(Display *);
    int (*next_event)(Display *, XEvent *);
    int (*destroy_window)(Display *, Window);
    GC (*create_gc)(Display *, Drawable, unsigned long, void *);
    int (*set_foreground)(Display *, GC, unsigned long);
    int (*set_font)(Display *, GC, Font);
    void *(*load_query_font)(Display *, const char *);
    int (*draw_string)(Display *, Drawable, GC, int, int, const char *, int);
} xlib;

static Display *display;
static Window window;
static GC graphics;
static Atom wm_protocols;
static Atom wm_delete_window;

#define LOAD(field, name) \
    do { \
        xlib.field = dlsym(library, name); \
        if (xlib.field == NULL) goto unavailable; \
    } while (0)

static int load_xlib(void) {
    void *library = dlopen("libX11.so.6", RTLD_NOW | RTLD_LOCAL);
    if (library == NULL) return 0;
    LOAD(open_display, "XOpenDisplay");
    LOAD(close_display, "XCloseDisplay");
    LOAD(default_root_window, "XDefaultRootWindow");
    LOAD(create_simple_window, "XCreateSimpleWindow");
    LOAD(map_window, "XMapWindow");
    LOAD(store_name, "XStoreName");
    LOAD(intern_atom, "XInternAtom");
    LOAD(change_property, "XChangeProperty");
    LOAD(set_wm_protocols, "XSetWMProtocols");
    LOAD(select_input, "XSelectInput");
    LOAD(flush, "XFlush");
    LOAD(next_event, "XNextEvent");
    LOAD(destroy_window, "XDestroyWindow");
    LOAD(create_gc, "XCreateGC");
    LOAD(set_foreground, "XSetForeground");
    LOAD(set_font, "XSetFont");
    LOAD(load_query_font, "XLoadQueryFont");
    LOAD(draw_string, "XDrawString");
    return 1;

unavailable:
    return 0;
}

static void draw_text(void) {
    xlib.draw_string(display, window, graphics, 10, 22, WINDOW_TEXT, (int)(sizeof(WINDOW_TEXT) - 1));
}

static int show_window(void) {
    Window root = xlib.default_root_window(display);
    /* A white window with a black border and black text, which holds for any common true-colour screen. */
    window = xlib.create_simple_window(display, root, 0, 0, 260, 110, 0, 0x000000, 0xFFFFFF);
    xlib.store_name(display, window, WINDOW_TITLE);

    /* Discord finds the process behind a window through this property. */
    long pid = (long)getpid();
    xlib.change_property(display, window, xlib.intern_atom(display, "_NET_WM_PID", 0), XA_CARDINAL, 32,
                         PROP_MODE_REPLACE, (const unsigned char *)&pid, 1);

    wm_protocols = xlib.intern_atom(display, "WM_PROTOCOLS", 0);
    wm_delete_window = xlib.intern_atom(display, "WM_DELETE_WINDOW", 0);
    xlib.set_wm_protocols(display, window, &wm_delete_window, 1);

    graphics = xlib.create_gc(display, window, 0, NULL);
    xlib.set_foreground(display, graphics, 0x000000);
    void *font = xlib.load_query_font(display, "fixed");
    if (font != NULL) {
        /* The first field of XFontStruct is the font's id. */
        xlib.set_font(display, graphics, *(Font *)font);
    }
    xlib.select_input(display, window, EXPOSURE_MASK);
    xlib.map_window(display, window);
    xlib.flush(display);

    for (;;) {
        XEvent event;
        xlib.next_event(display, &event);
        int type = *(int *)event;
        if (type == EXPOSE_EVENT) {
            draw_text();
        } else if (type == CLIENT_MESSAGE_EVENT) {
            XClientMessage *message = (XClientMessage *)event;
            if (message->message_type == wm_protocols && message->data[0] == (long)wm_delete_window) break;
        }
    }

    xlib.destroy_window(display, window);
    xlib.close_display(display);
    return 0;
}

int main(void) {
    if (load_xlib()) {
        display = xlib.open_display(NULL);
        if (display != NULL) return show_window();
    }

    /* Nothing to show a window with. The process stays up all the same: Discord also finds
     * games through /proc, and a windowless game beats a process that exits at once. */
    for (;;) pause();
}

#endif
