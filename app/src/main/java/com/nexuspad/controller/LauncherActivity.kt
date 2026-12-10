package com.nexuspad.controller

import android.content.Intent
import android.net.wifi.WifiManager
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class LauncherActivity : AppCompatActivity() {

    private lateinit var editHost: EditText
    private lateinit var txtScanStatus: TextView
    private val prefsName = "nexuspad_prefs"
    private val keyLastHost = "last_host"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_launcher)

        editHost = findViewById(R.id.editHost)
        txtScanStatus = findViewById(R.id.txtScanStatus)

        val prefs = getSharedPreferences(prefsName, MODE_PRIVATE)
        val savedHost = prefs.getString(keyLastHost, "192.168.8.140:8765") ?: "192.168.8.140:8765"
        editHost.setText(savedHost)

        findViewById<Button>(R.id.btnConnectWifi).setOnClickListener {
            val raw = editHost.text.toString().trim()
                .removePrefix("http://")
                .removePrefix("https://")
                .substringBefore("/")
            if (raw.isEmpty()) {
                Toast.makeText(this, "Enter your PC IP address (e.g. 192.168.8.140:8765)", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val host = if (raw.contains(":")) raw else "$raw:8765"
            prefs.edit().putString(keyLastHost, host).apply()
            launchGamepad(host)
        }

        findViewById<Button>(R.id.btnConnectUsbAdb).setOnClickListener {
            launchGamepad("localhost:8765")
        }

        findViewById<Button>(R.id.btnAutoScan).setOnClickListener {
            autoScanNetwork()
        }
    }

    private fun launchGamepad(host: String) {
        val intent = Intent(this, GamepadActivity::class.java).apply {
            putExtra(GamepadActivity.EXTRA_HOST, host)
        }
        startActivity(intent)
    }

    private fun autoScanNetwork() {
        val prefix = getLocalSubnetPrefix()
        if (prefix == null) {
            txtScanStatus.text = "Could not detect WiFi subnet. Enter PC IP manually."
            return
        }

        txtScanStatus.text = "Scanning $prefix.1 - $prefix.254 on port 8765..."
        val pool = Executors.newFixedThreadPool(32)
        val found = AtomicBoolean(false)

        for (i in 1..254) {
            val ip = "$prefix.$i"
            pool.execute {
                if (found.get()) return@execute
                try {
                    Socket().use { sock ->
                        sock.connect(InetSocketAddress(ip, 8765), 220)
                    }
                    if (found.compareAndSet(false, true)) {
                        val host = "$ip:8765"
                        runOnUiThread {
                            editHost.setText(host)
                            txtScanStatus.text = "Found PC Server at $host!"
                            getSharedPreferences(prefsName, MODE_PRIVATE)
                                .edit().putString(keyLastHost, host).apply()
                        }
                    }
                } catch (_: Exception) {
                }
            }
        }

        pool.shutdown()
        Thread {
            try {
                Thread.sleep(2400)
                if (!found.get()) {
                    runOnUiThread {
                        txtScanStatus.text = "No PC found on $prefix.x:8765. Check NexusPad.exe & Firewall."
                    }
                }
            } catch (_: Exception) {
            }
        }.start()
    }

    @Suppress("DEPRECATION")
    private fun getLocalSubnetPrefix(): String? {
        return try {
            val wm = applicationContext.getSystemService(WIFI_SERVICE) as WifiManager
            val ipInt = wm.connectionInfo.ipAddress
            if (ipInt == 0) return null
            val b1 = ipInt and 0xff
            val b2 = (ipInt shr 8) and 0xff
            val b3 = (ipInt shr 16) and 0xff
            "$b1.$b2.$b3"
        } catch (_: Exception) {
            null
        }
    }
}
