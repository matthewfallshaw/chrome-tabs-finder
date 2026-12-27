import errno
import os
import tempfile
import unittest
from unittest.mock import patch

import client


@unittest.skipUnless(hasattr(os, 'mkfifo'), 'requires POSIX FIFOs')
class ClientTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.pipe = os.path.join(directory.name, 'host.pipe')
        os.mkfifo(self.pipe)

    def open_reader(self) -> int:
        reader = os.open(self.pipe, os.O_RDONLY | os.O_NONBLOCK)
        self.addCleanup(os.close, reader)
        return reader

    def test_skips_fifo_without_a_reader(self) -> None:
        client.converse_with_host('"help"', self.pipe)
        self.assertTrue(os.path.exists(self.pipe))

    def test_propagates_other_open_errors(self) -> None:
        with self.assertRaises(FileNotFoundError):
            client.converse_with_host('"help"', self.pipe + '.missing')

    def test_sends_message_and_closes_writer(self) -> None:
        reader = self.open_reader()
        client.converse_with_host('"help"', self.pipe)
        self.assertEqual(os.read(reader, 1024), b'"help"')
        self.assertEqual(os.read(reader, 1), b'')

    def test_ignores_broken_pipe_and_closes_writer(self) -> None:
        reader = self.open_reader()
        error = BrokenPipeError(errno.EPIPE, 'broken pipe')
        with patch.object(client, 'send_to_host', side_effect=error):
            client.converse_with_host('"help"', self.pipe)
        self.assertEqual(os.read(reader, 1), b'')

    def test_propagates_write_enxio_and_closes_writer(self) -> None:
        reader = self.open_reader()
        error = OSError(errno.ENXIO, 'write failed')
        with patch.object(client, 'send_to_host', side_effect=error):
            with self.assertRaises(OSError) as caught:
                client.converse_with_host('"help"', self.pipe)
        self.assertIs(caught.exception, error)
        self.assertEqual(os.read(reader, 1), b'')
