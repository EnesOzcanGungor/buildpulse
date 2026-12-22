using System;

namespace BuildPulse.Telemetry
{
    /// <summary>
    /// Sabit boyutlu, GC tahsissiz tek-üretici tek-tüketici (SPSC) halka tamponu (Ring Buffer).
    /// İki aşamalı Peek/Commit desteği sayesinde ağ kesintilerinde örnekler kaybolmaz.
    /// </summary>
    public sealed class BuildPulseRingBuffer
    {
        private readonly TelemetrySample[] _buffer;
        private readonly object _sync = new object();
        private int _head;
        private int _tail;
        private int _count;
        private int _epoch;

        public int Capacity => _buffer.Length;

        public int Count
        {
            get
            {
                lock (_sync)
                {
                    return _count;
                }
            }
        }

        public BuildPulseRingBuffer(int capacity = 600)
        {
            if (capacity < 16)
            {
                throw new ArgumentOutOfRangeException(nameof(capacity), "Halka tampon kapasitesi en az 16 olmalıdır.");
            }
            _buffer = new TelemetrySample[capacity];
        }

        public void Push(in TelemetrySample sample)
        {
            lock (_sync)
            {
                _buffer[_head] = sample;
                _head = (_head + 1) % _buffer.Length;

                if (_count == _buffer.Length)
                {
                    // Tampon dolduysa en eski kaydın üzerine yaz (oyun ana döngüsünü asla bloklama)
                    _tail = (_tail + 1) % _buffer.Length;
                }
                else
                {
                    _count++;
                }
            }
        }

        /// <summary>
        /// Örnekleri kuyruktan silmeden kopyalar. Gönderim başarılıysa CommitDrain çağrılmalıdır.
        /// </summary>
        public TelemetrySample[] PeekBatch(int maxItems, out int epoch)
        {
            lock (_sync)
            {
                epoch = _epoch;
                if (_count == 0 || maxItems <= 0)
                {
                    return Array.Empty<TelemetrySample>();
                }

                int take = _count < maxItems ? _count : maxItems;
                var result = new TelemetrySample[take];
                for (int i = 0; i < take; i++)
                {
                    int idx = (_tail + i) % _buffer.Length;
                    result[i] = _buffer[idx];
                }
                return result;
            }
        }

        /// <summary>
        /// Ağ gönderimi onaylandıktan sonra kuyruğu ilerletir. Arada Clear() çağrıldıysa işlem atlanır.
        /// </summary>
        public void CommitDrain(int count, int epoch)
        {
            lock (_sync)
            {
                if (epoch != _epoch || count <= 0 || _count == 0)
                {
                    return;
                }

                int remove = count < _count ? count : _count;
                _tail = (_tail + remove) % _buffer.Length;
                _count -= remove;
            }
        }

        public TelemetrySample[] DrainBatch(int maxItems)
        {
            lock (_sync)
            {
                if (_count == 0 || maxItems <= 0)
                {
                    return Array.Empty<TelemetrySample>();
                }

                int take = _count < maxItems ? _count : maxItems;
                var result = new TelemetrySample[take];
                for (int i = 0; i < take; i++)
                {
                    result[i] = _buffer[_tail];
                    _tail = (_tail + 1) % _buffer.Length;
                }
                _count -= take;
                return result;
            }
        }

        public void Clear()
        {
            lock (_sync)
            {
                _head = 0;
                _tail = 0;
                _count = 0;
                _epoch++;
            }
        }
    }
}
