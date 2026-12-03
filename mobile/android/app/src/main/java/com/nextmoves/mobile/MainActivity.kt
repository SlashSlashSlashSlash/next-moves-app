package com.nextmoves.mobile

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle
import android.text.InputType
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText

/**
 * Phone-sized window for Next Moves.
 *
 * The Rust/C ML core and SQLite store are Windows-only, so they keep running on the machine that
 * hosts Next Moves (your PC, or a hosted deployment). This app connects to that server and
 * remembers its address.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private var unreachableDialog: AlertDialog? = null

    private val prefs get() = getSharedPreferences("next_moves", MODE_PRIVATE)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        web = WebView(this)
        setContentView(web)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        }
        web.webViewClient = object : WebViewClient() {
            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                if (request.isForMainFrame) showUnreachable(request.url.toString())
            }
        }

        val restored = savedInstanceState?.let { web.restoreState(it) }
        if (restored == null) loadSaved()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    private fun loadSaved() {
        val saved = prefs.getString(KEY_SERVER, null)
        if (saved.isNullOrBlank()) askServer() else web.loadUrl(saved)
    }

    private fun normalize(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return DEFAULT_SERVER
        return if (trimmed.contains("://")) trimmed else "http://$trimmed"
    }

    private fun askServer() {
        val input = EditText(this).apply {
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            hint = "http://192.168.1.50:3000"
            setText(prefs.getString(KEY_SERVER, DEFAULT_SERVER))
            setSelection(text.length)
        }
        AlertDialog.Builder(this)
            .setTitle("Next Moves server")
            .setMessage("Enter the address of the machine running Next Moves.")
            .setView(input)
            .setCancelable(false)
            .setPositiveButton("Connect") { _, _ ->
                val url = normalize(input.text.toString())
                prefs.edit().putString(KEY_SERVER, url).apply()
                web.loadUrl(url)
            }
            .show()
    }

    private fun showUnreachable(url: String) {
        if (isFinishing || unreachableDialog?.isShowing == true) return
        unreachableDialog = AlertDialog.Builder(this)
            .setTitle("Can't reach Next Moves")
            .setMessage(
                "Couldn't load $url\n\nMake sure the server is running and your phone " +
                    "is on the same network."
            )
            .setPositiveButton("Retry") { _, _ -> web.reload() }
            .setNeutralButton("Change server") { _, _ -> askServer() }
            .setNegativeButton("Close", null)
            .show()
    }

    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onBackPressed() {
        if (web.canGoBack()) {
            web.goBack()
        } else {
            AlertDialog.Builder(this)
                .setItems(arrayOf("Change server", "Exit")) { _, which ->
                    if (which == 0) askServer() else finish()
                }
                .show()
        }
    }

    companion object {
        private const val KEY_SERVER = "server_url"
        // 10.0.2.2 is the host machine when running in the Android emulator.
        private const val DEFAULT_SERVER = "http://10.0.2.2:3000"
    }
}
