package org.wikimf.reader

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.time.Instant

class DeviceLoginTest {
    @Test fun deadlineUsesJapanTimeIncludingMidnightAndFractionalSeconds() {
        fun deadline(value: String) = LoginCode("id", "0123ABCD", "", Instant.parse(value)).deadline
        assertEquals("1月1日 23:35", deadline("2027-01-01T14:35:34.009317+00:00"))
        assertEquals("1月2日 00:05", deadline("2027-01-01T15:05:00Z"))
    }

    @Test fun restoredLoginChecksImmediatelyEvenInLastThreeSeconds() = runBlocking {
        var clock = 0L
        val result = JSONObject()
        assertSame(result, awaitApproval(Instant.ofEpochSecond(3), 5, { clock }, { clock += it }, {}, restored = true) { result })
        assertEquals(0L, clock)
    }

    @Test fun exchangeRetriesOnlyUntilApprovedAndHonorsServerDelays() = runBlocking {
        var clock = 0L
        val attempts = mutableListOf<Long>()
        val offline = mutableListOf<Boolean>()
        val result = JSONObject()
        assertSame(result, awaitApproval(Instant.ofEpochSecond(90), 6, { clock }, { clock += it }, { offline.add(it) }) {
            attempts.add(clock)
            when (attempts.size) {
                1 -> throw ApiFailure(409, "authorization_pending")
                2 -> throw ApiFailure(429, "slow_down", 10000)
                3 -> throw IOException("offline")
                4 -> throw ApiFailure(503, "server_error")
                else -> result
            }
        })
        assertEquals(listOf(6000L, 12000L, 22000L, 28000L, 34000L), attempts)
        assertEquals(listOf(false, false, true, true), offline)
    }

    @Test fun expirationStopsAtDeadlineEvenWithLongRetryAfter() = runBlocking {
        var clock = 0L
        var attempts = 0
        val error = runCatching {
            awaitApproval(Instant.ofEpochSecond(8), 0, { clock }, { clock += it }, {}) {
                attempts++
                assertEquals(5000L, clock)
                throw ApiFailure(429, "slow_down", 15000)
            }
        }.exceptionOrNull()
        assertEquals(410, (error as ApiFailure).code)
        assertEquals(8000L, clock)
        assertEquals(1, attempts)
    }

    @Test fun terminalErrorsAndCancellationEndPolling() = runBlocking {
        for (error in listOf(ApiFailure(410, "device_link_expired"), ApiFailure(403, "invalid_device_secret"),
            ApiFailure(401, "device_binding_changed"), CancellationException())) {
            var attempts = 0
            val thrown = runCatching {
                awaitApproval(Instant.ofEpochSecond(15), 5, { 0L }, {}, {}) {
                    check(++attempts == 1)
                    throw error
                }
            }.exceptionOrNull()
            assertSame(error, thrown)
        }
    }
}
